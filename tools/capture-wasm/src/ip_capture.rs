//! Supplement public processor observations with wire sizes and capture-interface
//! identity. BACnet classification/property decoding remains in ot-pcap-processor.
use bacnet_bip_codec::{Bvll, decode as decode_bvll};
use bacnet_bip_codec::ipv6::Bvll6Frame;
use etherparse::{SlicedPacket, TransportSlice};
use pcap_file::{
    DataLink, Endianness,
    pcap::PcapParser,
    pcapng::{Block, PcapNgParser},
};
use serde_json::{Value, json};
use std::{collections::BTreeMap, io};

pub fn enrich_capture(
    bytes: &[u8],
    mut observations: BTreeMap<u64, Value>,
) -> io::Result<(Vec<Value>, Vec<Value>)> {
    let mut frames = Vec::new();
    let mut interfaces = Vec::new();
    let mut ids = BTreeMap::new();
    let packet_index = std::cell::Cell::new(0_u64);
    if observations.is_empty() {
        return Ok((frames, interfaces));
    }
    let mut packet = |link: DataLink,
                      section: usize,
                      interface: u32,
                      data: &[u8]|
     -> io::Result<()> {
        packet_index.set(packet_index.get() + 1);
        let Some(mut f) = observations.remove(&packet_index.get()) else {
            return Ok(());
        };
        let next = ids.len();
        let id = *ids.entry((section,interface)).or_insert_with(|| { interfaces.push(json!({"id":next,"section":section,"interface":interface,"linkType":u32::from(link)})); next });
        f["interface"] = json!(id);
        if let Some(origin) = f["bvlc"]["details"]["data"]["original_address"].as_str() {
            f["originEndpoint"] = json!(origin);
        }
        let envelope_kind = f["bvlc"]["details"]["data"]["kind"].as_str().unwrap_or("");
        f["broadcastDelivery"] = json!(matches!(envelope_kind, "forwarded_npdu" | "original_broadcast_npdu" | "distribute_broadcast_to_network") || f["destinationAddress"]["kind"] == "local-broadcast");
        // Control, unknown and malformed envelopes are observations in their own
        // right. They need no NPDU, and must not disappear in the size pass.
        if f["kind"] == "bvlc" || f["bvlc"]["npdu_error"].is_string() {
            frames.push(f);
            return Ok(());
        }
        let sliced = match link {
            DataLink::ETHERNET => SlicedPacket::from_ethernet(data),
            DataLink::RAW | DataLink::IPV4 | DataLink::IPV6 => SlicedPacket::from_ip(data),
            DataLink::LINUX_SLL if data.len() >= 16 => SlicedPacket::from_ether_type(
                u16::from_be_bytes([data[14], data[15]]).into(),
                &data[16..],
            ),
            DataLink::LINUX_SLL2 if data.len() >= 20 => SlicedPacket::from_ether_type(
                u16::from_be_bytes([data[0], data[1]]).into(),
                &data[20..],
            ),
            DataLink::NULL | DataLink::LOOP if data.len() >= 4 => SlicedPacket::from_ip(&data[4..]),
            _ => return Ok(()),
        }
        .map_err(|e| io::Error::other(e.to_string()))?;
        let Some(TransportSlice::Udp(udp)) = sliced.transport else {
            return Ok(());
        };
        let npdu = if udp.payload().first() == Some(&0x82) {
            Bvll6Frame::decode(udp.payload()).and_then(|frame| frame.message())
                .map_err(|e| io::Error::other(e.to_string()))?.npdu()
        } else { match decode_bvll(udp.payload()).map_err(|e| io::Error::other(e.to_string()))? {
            Bvll::OriginalUnicastNpdu(data) => {
                f["broadcastDelivery"] = json!(false);
                Some(data)
            }
            Bvll::OriginalBroadcastNpdu(data) | Bvll::DistributeBroadcastToNetwork(data) => {
                f["broadcastDelivery"] = json!(true);
                Some(data)
            }
            Bvll::ForwardedNpdu { origin, npdu } => {
                f["originEndpoint"] = json!(origin.to_string());
                f["broadcastDelivery"] = json!(true);
                Some(npdu)
            }
            _ => None,
        }};
        if let Some(npdu) = npdu { crate::enrich_npdu(&mut f, npdu)?; }
        frames.push(f);
        Ok(())
    };
    // The upstream analyzer has already validated metadata and decided which
    // packet indices are usable. Walk only trustworthy container boundaries here;
    // malformed records must neither abort enrichment nor shift those indices.
    if bytes.starts_with(&[0x0a, 0x0d, 0x0d, 0x0a]) {
        let (mut remaining, mut parser) = PcapNgParser::new(bytes).map_err(io::Error::other)?;
        let mut links = Vec::new();
        let mut section = 0;
        while remaining.len() >= 12 {
            let endian = if remaining[..4] == [0x0a, 0x0d, 0x0d, 0x0a] {
                match remaining[8..12] {
                    [0x1a, 0x2b, 0x3c, 0x4d] => Endianness::Big,
                    [0x4d, 0x3c, 0x2b, 0x1a] => Endianness::Little,
                    _ => break,
                }
            } else {
                parser.section().endianness
            };
            let length = word(&remaining[4..8], endian) as usize;
            if length < 12 || length % 4 != 0 || length > remaining.len() {
                break;
            }
            let (record, rest) = remaining.split_at(length);
            remaining = rest;
            // Upstream treats oversized records as one skipped packet.
            if length > 8_000_000 {
                packet_index.set(packet_index.get() + 1);
                continue;
            }
            let block = match parser.next_block(record) {
                Ok((_, block)) => block,
                Err(_) => {
                    if matches!(word(&record[..4], endian), 2 | 3 | 6) {
                        packet_index.set(packet_index.get() + 1);
                    }
                    continue;
                }
            };
            match block {
                Block::SectionHeader(_) => {
                    section += 1;
                    links.clear();
                }
                Block::InterfaceDescription(d) => links.push(d.linktype),
                Block::EnhancedPacket(p) => {
                    if let Some(link) = links.get(p.interface_id as usize) {
                        packet(*link, section, p.interface_id, &p.data)?;
                    } else {
                        packet_index.set(packet_index.get() + 1);
                    }
                }
                Block::Packet(p) => {
                    if let Some(link) = links.get(p.interface_id as usize) {
                        packet(*link, section, u32::from(p.interface_id), &p.data)?;
                    } else {
                        packet_index.set(packet_index.get() + 1);
                    }
                }
                Block::SimplePacket(p) => {
                    if let Some(link) = links.first() {
                        packet(*link, section, 0, &p.data)?;
                    } else {
                        packet_index.set(packet_index.get() + 1);
                    }
                }
                _ => {}
            }
        }
    } else {
        let (mut remaining, parser) = PcapParser::new(bytes).map_err(io::Error::other)?;
        let header = parser.header();
        while remaining.len() >= 16 {
            let length = 16_u64 + u64::from(word(&remaining[8..12], header.endianness));
            if length > remaining.len() as u64 {
                break;
            }
            let (record, rest) = remaining.split_at(length as usize);
            remaining = rest;
            if length > 8_000_000 {
                packet_index.set(packet_index.get() + 1);
                continue;
            }
            match parser.next_packet(record) {
                Ok((_, p)) => packet(header.datalink, 0, 0, &p.data)?,
                Err(_) => packet_index.set(packet_index.get() + 1),
            }
        }
    }
    Ok((frames, interfaces))
}

fn word(bytes: &[u8], endian: Endianness) -> u32 {
    let b = bytes.try_into().unwrap();
    match endian {
        Endianness::Big => u32::from_be_bytes(b),
        Endianness::Little => u32::from_le_bytes(b),
    }
}
