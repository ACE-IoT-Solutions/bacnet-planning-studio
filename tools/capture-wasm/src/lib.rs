use ot_pcap_processor::{
    Analyzer, BacnetAddress, BacnetMessageKind, BacnetRequestDetails, CaptureObservation, MstpBusId,
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::{self, Cursor},
};
use wasm_bindgen::prelude::*;

fn address(a: &BacnetAddress) -> Option<Value> {
    match a {
        BacnetAddress::Station {
            network: Some(network),
            mac,
        } => Some(json!({"network":network,"mac":hex(mac)})),
        BacnetAddress::RemoteBroadcast { network } => Some(json!({"network":network,"mac":""})),
        BacnetAddress::GlobalBroadcast => Some(json!({"network":65535,"mac":""})),
        _ => None,
    }
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn decode(bytes: &[u8]) -> io::Result<Value> {
    if bytes.len() > 64 * 1024 * 1024 {
        return Err(io::Error::other("Capture limit is 64 MiB"));
    }
    let mut analyzer = Analyzer::default();
    let mut frames = Vec::new();
    let mut buses = BTreeMap::<MstpBusId, usize>::new();
    let mut invalid = 0;
    analyzer.read_capture_link_observations(Cursor::new(bytes), |state, event| {
        if state.total_packets > 500_000 { return Err(io::Error::other("Capture limit is 500,000 packets")); }
        let frame = match event {
            CaptureObservation::Mstp(f) => f,
            CaptureObservation::InvalidMstp(f) => { let next = buses.len(); buses.entry(f.bus).or_insert(next); invalid += 1; return Ok(()); },
            CaptureObservation::BacnetIp(_) => return Ok(()),
        };
        let next = buses.len(); let interface = *buses.entry(frame.bus).or_insert(next);
        let mut f = json!({"time":frame.timestamp.map(|t|t.as_secs_f64()),"interface":interface,"type":frame.frame_type.to_raw(),"source":frame.source,"destination":frame.destination,"length":frame.wire_data_length});
        if let Some(b) = frame.bacnet {
            if let Some(a) = address(&b.source) { f["logicalSource"] = a; }
            if let Some(a) = address(&b.destination) { f["logicalDestination"] = a; }
            // Reuse the public NPDU decoder only for byte lengths/opaque parameters;
            // APDU classification and property decoding come from the processor.
            let npdu = bacnet_npdu::Npdu::decode(&frame.data).map_err(|e|io::Error::other(e.to_string()))?;
            f["npduBytes"] = json!(frame.data.len() - npdu.payload.len());
            f["apduBytes"] = json!(npdu.payload.len());
            f["kind"] = json!(match b.message_kind {
                BacnetMessageKind::ConfirmedRequest => "request", BacnetMessageKind::UnconfirmedRequest => "unconfirmed",
                BacnetMessageKind::SimpleAck | BacnetMessageKind::ComplexAck => "reply",
                BacnetMessageKind::Error | BacnetMessageKind::Reject | BacnetMessageKind::Abort => "error",
                BacnetMessageKind::NetworkMessage {..} => "network", _ => "other",
            });
            f["invoke"] = json!(b.invoke_id); f["service"] = json!(b.service.map(|s|s.choice));
            f["segmented"] = json!(b.segmentation.segmented);
            f["malformed"] = json!(matches!(b.request_details, BacnetRequestDetails::Malformed {..}));
            f["signature"] = match b.request_details {
                BacnetRequestDetails::Decoded(objects) => json!(json!(objects.into_iter().map(|o|json!({"type":o.object_type,"instance":o.instance,"properties":o.properties.into_iter().map(|p|json!([p.property_identifier,p.array_index])).collect::<Vec<_>>()})).collect::<Vec<_>>()).to_string()),
                _ => json!(hex(npdu.payload.get(2..).unwrap_or_default())),
            };
            if f["kind"] == "unconfirmed" && f["service"] == 8 {
                match bacnet_services::who_is::WhoIsRequest::decode(npdu.payload.get(2..).unwrap_or_default()) {
                    Ok(w) => { f["whoIsLow"] = json!(w.range.map(|r|r.low())); f["whoIsHigh"] = json!(w.range.map(|r|r.high())); },
                    Err(_) => f["malformed"] = json!(true),
                }
            }
            if f["kind"] == "unconfirmed" && f["service"] == 0
                && let Ok(iam) = bacnet_services::who_is::IAmRequest::decode(npdu.payload.get(2..).unwrap_or_default()) {
                f["deviceInstance"] = json!(iam.object_identifier.instance_number()); f["vendorId"] = json!(iam.vendor_id);
            }
        }
        frames.push(f);
        // Workload inference doesn't consume topology/OTLP data; release transient events.
        state.acknowledge_events(state.pending_events().len());
        Ok(())
    })?;
    if analyzer.total_packets > 500_000 {
        return Err(io::Error::other("Capture limit is 500,000 packets"));
    }
    let interfaces = buses.into_iter().map(|(bus,id)|json!({"id":id,"linkType":165,"section":bus.section,"interface":bus.interface})).collect::<Vec<_>>();
    Ok(
        json!({"decoder":"ot-pcap-processor","version":"0.4.0","totalPackets":analyzer.total_packets,"invalidPackets":invalid,"unsupportedPackets":analyzer.total_packets - frames.len() as u64 - invalid,"interfaces":interfaces,"frames":frames}),
    )
}

#[wasm_bindgen]
pub fn decode_mstp_capture(bytes: &[u8]) -> Result<String, JsValue> {
    decode(bytes)
        .map(|v| v.to_string())
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use bacnet_mstp_codec::{Frame, FrameType};
    use pcap_file::{
        DataLink,
        pcap::{PcapHeader, PcapPacket, PcapWriter},
    };
    use std::time::Duration;
    fn wire(apdu: &[u8]) -> Vec<u8> {
        let mut data = vec![1, 4];
        data.extend_from_slice(apdu);
        let mut out = vec![0; 1024];
        let n = Frame::new(FrameType::from_raw(5), 2, 1, &data)
            .encode_into(&mut out)
            .unwrap();
        out.truncate(n);
        out
    }
    fn capture(packets: &[Vec<u8>]) -> Vec<u8> {
        let mut w = PcapWriter::with_header(
            Vec::new(),
            PcapHeader {
                datalink: DataLink::BACNET_MS_TP,
                ..Default::default()
            },
        )
        .unwrap();
        for (i, p) in packets.iter().enumerate() {
            w.write_packet(&PcapPacket::new(
                Duration::from_secs(i as u64),
                p.len() as u32,
                p,
            ))
            .unwrap();
        }
        w.into_writer()
    }
    #[test]
    fn references_preserve_one_rpm_batch_and_ignore_write_value_changes() {
        let rpm = wire(&[
            0, 1, 1, 14, 0x0c, 0, 0, 0, 1, 0x1e, 0x09, 85, 0x09, 111, 0x1f,
        ]);
        let wp1 = wire(&[0, 1, 2, 15, 0x0c, 0, 0, 0, 1, 0x19, 85, 0x3e, 0x21, 7, 0x3f]);
        let wp2 = wire(&[0, 1, 3, 15, 0x0c, 0, 0, 0, 1, 0x19, 85, 0x3e, 0x21, 8, 0x3f]);
        let v = decode(&capture(&[rpm, wp1, wp2])).unwrap();
        let fs = v["frames"].as_array().unwrap();
        assert_eq!(fs.len(), 3);
        assert_eq!(fs[0]["service"], 14);
        assert_eq!(fs[0]["malformed"], false);
        assert!(fs[0]["signature"].as_str().unwrap().contains("111"));
        assert_eq!(fs[1]["signature"], fs[2]["signature"]);
        assert_eq!(fs[1]["apduBytes"], 15);
    }
    #[test]
    fn who_is_range_is_not_mistaken_for_unbounded_discovery() {
        let mut packet = wire(&[0x10, 8, 0x09, 42, 0x19, 42]);
        // Change link destination to broadcast through the codec, with a global NPDU.
        let data = [1, 0x20, 255, 255, 0, 255, 0x10, 8, 0x09, 42, 0x19, 42];
        let mut out = vec![0; 100];
        let n = Frame::new(FrameType::from_raw(6), 255, 1, &data)
            .encode_into(&mut out)
            .unwrap();
        out.truncate(n);
        packet.clone_from(&out);
        let v = decode(&capture(&[packet])).unwrap();
        assert_eq!(v["frames"][0]["whoIsLow"], 42);
        assert_eq!(v["frames"][0]["whoIsHigh"], 42);
        assert_eq!(v["frames"][0]["logicalDestination"]["network"], 65535);
    }
}
