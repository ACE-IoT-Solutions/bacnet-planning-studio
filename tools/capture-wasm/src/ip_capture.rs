//! Supplement public processor observations with wire sizes and capture-interface
//! identity. BACnet classification/property decoding remains in ot-pcap-processor.
use bacnet_bip_codec::{Bvll, decode as decode_bvll};
use etherparse::{SlicedPacket, TransportSlice};
use pcap_file::{
    DataLink,
    pcap::PcapReader,
    pcapng::{Block, PcapNgReader},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::{self, Cursor},
};

pub fn enrich_capture(
    bytes: &[u8],
    mut observations: BTreeMap<u64, Value>,
) -> io::Result<(Vec<Value>, Vec<Value>)> {
    let mut frames = Vec::new();
    let mut interfaces = Vec::new();
    let mut ids = BTreeMap::new();
    let mut packet_index = 0;
    if observations.is_empty() {
        return Ok((frames, interfaces));
    }
    let mut packet = |link: DataLink,
                      section: usize,
                      interface: u32,
                      data: &[u8]|
     -> io::Result<()> {
        packet_index += 1;
        let Some(mut f) = observations.remove(&packet_index) else {
            return Ok(());
        };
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
        let bvll = decode_bvll(udp.payload()).map_err(|e| io::Error::other(e.to_string()))?;
        let npdu = match bvll {
            Bvll::OriginalUnicastNpdu(data) => {
                f["broadcastDelivery"] = json!(false);
                data
            }
            Bvll::OriginalBroadcastNpdu(data) | Bvll::DistributeBroadcastToNetwork(data) => {
                f["broadcastDelivery"] = json!(true);
                data
            }
            Bvll::ForwardedNpdu { origin, npdu } => {
                f["originEndpoint"] = json!(origin.to_string());
                f["broadcastDelivery"] = json!(true);
                npdu
            }
            _ => return Ok(()),
        };
        crate::enrich_npdu(&mut f, npdu)?;
        let next = ids.len();
        let id = *ids.entry((section,interface)).or_insert_with(|| { interfaces.push(json!({"id":next,"section":section,"interface":interface,"linkType":u32::from(link)})); next });
        f["interface"] = json!(id);
        frames.push(f);
        Ok(())
    };
    if bytes.starts_with(&[0x0a, 0x0d, 0x0d, 0x0a]) {
        let mut reader = PcapNgReader::new(Cursor::new(bytes)).map_err(io::Error::other)?;
        let mut links = Vec::new();
        let mut section = 0;
        while let Some(block) = reader.next_block() {
            match block.map_err(io::Error::other)? {
                Block::SectionHeader(_) => {
                    section += 1;
                    links.clear();
                }
                Block::InterfaceDescription(d) => links.push(d.linktype),
                Block::EnhancedPacket(p) => packet(
                    *links
                        .get(p.interface_id as usize)
                        .ok_or_else(|| io::Error::other("Unknown interface"))?,
                    section,
                    p.interface_id,
                    &p.data,
                )?,
                Block::Packet(p) => packet(
                    *links
                        .get(p.interface_id as usize)
                        .ok_or_else(|| io::Error::other("Unknown interface"))?,
                    section,
                    u32::from(p.interface_id),
                    &p.data,
                )?,
                Block::SimplePacket(p) => packet(
                    *links
                        .first()
                        .ok_or_else(|| io::Error::other("Missing interface"))?,
                    section,
                    0,
                    &p.data,
                )?,
                _ => {}
            }
        }
    } else {
        let mut reader = PcapReader::new(Cursor::new(bytes)).map_err(io::Error::other)?;
        let link = reader.header().datalink;
        while let Some(p) = reader.next_packet() {
            packet(link, 0, 0, &p.map_err(io::Error::other)?.data)?;
        }
    }
    Ok((frames, interfaces))
}
