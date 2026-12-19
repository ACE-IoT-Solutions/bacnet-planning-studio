import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initSync, decode_mstp_capture } from '../src/lib/capture-decoder/capture_decoder.js';
import { makeBvlcCapture, makeIpServiceCapture, makeIpTrunkCapture } from './fixtures/ip-trunk-capture.mjs';
import { captureTraffic, captureTrafficData, captureTrafficGraph } from '../src/lib/capture-analysis';
import { captureInspection, captureTimeRange } from '../src/lib/capture-inspection';
import { captureDiagram } from '../src/lib/capture-diagram';
import { inferIpMstpCapture, ipCaptureNetworks } from '../src/lib/mstp-ip-capture';
import { sankeyNodeKey } from '../src/lib/sankey-inspection';

beforeAll(() => initSync({ module: readFileSync(new URL('../src/lib/capture-decoder/capture_decoder_bg.wasm', import.meta.url)) }));
const u16 = n => [n >> 8, n & 255];
const packet = (fn, body = [], type = 0x81) => [type, fn, ...u16(body.length + 4), ...body];
const peer = [10,0,0,9,0xba,0xc0], bdt = [...peer,255,255,255,0];
const whoIs = [1,0,0x10,8];
const decode = (packets, ipv6 = false) => JSON.parse(decode_mstp_capture(makeBvlcCapture(packets, ipv6)));
const controls = [packet(0,[0,0]),packet(0,[0,0x30]),packet(1,bdt),packet(2),packet(3,bdt),
  packet(5,[0,60]),packet(6),packet(7,[...peer,0,60,0,30]),packet(8,peer)];

function conserve(graph) {
  for (const stage of [0,1,2]) expect(graph.nodes.filter(n=>n.stage===stage).reduce((n,v)=>n+v.count,0)).toBe(graph.total);
  for (const node of graph.nodes) {
    if (node.stage > 0) expect(graph.links.filter(l=>l.target===node.id).reduce((n,l)=>n+l.count,0)).toBe(node.count);
    if (node.stage < 2) expect(graph.links.filter(l=>l.source===node.id).reduce((n,l)=>n+l.count,0)).toBe(node.count);
  }
}

describe('0.9.0 BVLC observations and analysis', () => {
  it('keeps all IPv4 control functions, NPDU envelopes and unknown functions as one record each', () => {
    const packets = [...controls, packet(4,[...peer,...whoIs]),packet(9,whoIs),packet(10,whoIs),packet(11,whoIs),packet(127,[1])];
    const decoded = decode(packets);
    expect(decoded.version).toBe('0.9.0');
    expect(decoded.totalPackets).toBe(packets.length);
    expect(decoded.ipFrames).toHaveLength(packets.length);
    expect(decoded.unsupportedPackets).toBe(0);
    expect(decoded.ipFrames.map(f=>f.bvlc.function.code)).toEqual(packets.map(p=>p[1]));
    expect(decoded.ipFrames[controls.length]).toMatchObject({originEndpoint:'10.0.0.9:47808',kind:'unconfirmed',service:8,broadcastDelivery:true});
    expect(decoded.ipFrames.at(-1)).toMatchObject({kind:'bvlc',bvlc:{function:{code:127,defined:false},details:{status:'unsupported'}}});
    for (const categories of ['service','family','message','delivery','bvlc']) {
      const graph = captureTrafficGraph(captureTraffic(decoded,'all','wire',{categories}));
      expect(graph.total).toBe(packets.length); conserve(graph);
    }
    expect(captureTrafficGraph(captureTraffic(decoded,'ip:0','wire',{includeOther:true})).total).toBe(packets.length);
    const filtered = captureTrafficGraph(captureTraffic(decoded,'all','wire',{includeBvlcControl:false,includeOther:true}));
    expect(filtered.total).toBe(4); conserve(filtered);
    expect(captureTraffic(decoded).some(r=>r.bad && /Result/.test(r.category))).toBe(true);
    expect(captureTraffic(decoded).filter(r=>/Result/.test(r.category)).map(r=>[r.bad,r.count])).toEqual([[false,1],[true,1]]);
    expect(captureTraffic(decoded).find(r=>/Function 127/.test(r.category)).bad).toBe(false);
  });
  it('shows captured result codes, registration TTL and table values in pinned inspection', () => {
    const decoded = decode(controls), traffic = captureTraffic(decoded), data = captureTrafficData(traffic);
    const inspect = pattern => {
      const node = data.nodes.find(n=>n.stage===1 && pattern.test(n.label));
      return captureInspection({id:sankeyNodeKey(node.id),kind:'node',nodeId:node.id,label:node.label,value:1},traffic,data,captureTimeRange(decoded,'all'));
    };
    expect(inspect(/RegisterForeignDevice/).protocolDetails).toEqual(expect.arrayContaining([
      {label:'Registration TTL (seconds)',value:'60 · 1 records'},
    ]));
    expect(inspect(/ReadForeignDeviceTableAck/).protocolDetails.some(f=>f.value.includes('remaining 30s'))).toBe(true);
    expect(inspect(/ReadBroadcastDistributionTableAck/).protocolDetails.some(f=>f.value.includes('255.255.255.0'))).toBe(true);
    const results = inspect(/Result/);
    expect(results.protocolDetails.filter(f=>f.label==='BVLC result')).toHaveLength(2);
    expect(results.notes.join(' ')).toContain('not application delivery or packet loss');
    expect(ipCaptureNetworks(decoded,0)).toEqual([]);
    const project = captureDiagram(decoded,'controls.pcap','all');
    expect(project.subnets.flatMap(s=>s.devices).some(d=>d.name.includes('10.0.0.9'))).toBe(false);
  });
  it('retains malformed BVLC and NPDU records with attributed endpoints and error details', () => {
    const decoded = decode([packet(5,[0]),packet(10,[0]),packet(2)]);
    expect(decoded.ipFrames).toHaveLength(3);
    expect(decoded.ipFrames[0]).toMatchObject({kind:'bvlc',malformed:true,bvlc:{details:{status:'malformed'}}});
    expect(decoded.ipFrames[1]).toMatchObject({malformed:true,bvlc:{npdu_error:expect.any(String)}});
    const rows = captureTraffic(decoded);
    expect(rows.map(r=>r.category)).toEqual(expect.arrayContaining(['Malformed BVLC','Malformed BACnet NPDU']));
    expect(rows.filter(r=>r.bad)).toHaveLength(2);
    expect(rows[0].facts.some(f=>f.label==='BVLC error')).toBe(true);
    expect(rows[1].facts.some(f=>f.label==='NPDU error')).toBe(true);
    expect(captureTrafficGraph(rows).total).toBe(3);
  });
  it('leaves simulator workloads unchanged when BVLC controls are also present', () => {
    const baseline = JSON.parse(decode_mstp_capture(makeIpTrunkCapture())), extra = decode(controls);
    const options = { interfaceId:0, network:15, routerEndpoint:'10.0.0.1:47808', routerMac:0,
      baudRate:38400, intervalStatistic:'mean', includeSingletons:true, repeat:true };
    const before = inferIpMstpCapture(baseline,'mixed.pcap','a'.repeat(64),options);
    const after = inferIpMstpCapture({...baseline,totalPackets:baseline.totalPackets+extra.totalPackets,
      ipFrames:[...baseline.ipFrames,...extra.ipFrames]},'mixed.pcap','a'.repeat(64),options);
    expect(after.config.input.schedulers).toEqual(before.config.input.schedulers);
    expect(after.config.input.devices).toEqual(before.config.input.devices);
    expect(after.evidence.validFrames).toBe(before.evidence.validFrames);
  });
  it('handles IPv6 controls, VMACs and NPDU envelopes without using IPv4 function numbers', () => {
    const src=[0,0,1], dst=[0,0,2];
    const decoded = decode([packet(0,[...src,0,0],0x82),packet(3,[...src,...dst],0x82),
      packet(1,[...src,...dst,...whoIs],0x82),packet(2,[...src,...whoIs],0x82),packet(11,src,0x82)],true);
    expect(decoded.ipFrames).toHaveLength(5);
    expect(decoded.ipFrames[1]).toMatchObject({kind:'bvlc',bvlc:{function:{name:'address_resolution'},source_vmac:src}});
    expect(decoded.ipFrames[2]).toMatchObject({kind:'unconfirmed',service:8,bvlc:{destination_vmac:dst},broadcastDelivery:false});
    expect(decoded.ipFrames[3]).toMatchObject({kind:'unconfirmed',service:8,broadcastDelivery:true});
    expect(decoded.ipFrames[4].bvlc.function.defined).toBe(false);
    const rows=captureTraffic(decoded,'all','logical',{categories:'bvlc'});
    expect(rows.some(r=>r.category==='BVLC IPv6 · AddressResolution')).toBe(true);
    expect(rows.some(r=>r.source==='VMAC 00:00:01')).toBe(true);
    expect(captureTrafficGraph(rows).total).toBe(5);
    expect(captureTraffic(decoded,'all','wire',{includeBvlcControl:false}).reduce((n,r)=>n+r.count,0)).toBe(2);
  });
  it('preserves the forwarded IPv6 origin alongside the captured transport endpoints', () => {
    const address = [0x20,1,0xd,0xb8,...Array(11).fill(0),9,0xba,0xc0];
    const decoded = decode([packet(8,[0,0,1,...address,...whoIs],0x82)],true);
    expect(decoded.ipFrames[0]).toMatchObject({kind:'unconfirmed',service:8,originEndpoint:'[2001:db8::9]:47808',
      outerSource:'[2001:db8::2]:47808',broadcastDelivery:true});
    expect(captureTraffic(decoded)[0].facts.some(f=>f.label==='Forwarded origin'&&f.value==='[2001:db8::9]:47808')).toBe(true);
  });
  it('distinguishes acknowledgments, errors, rejects, aborts and named network messages', () => {
    const decoded=JSON.parse(decode_mstp_capture(makeIpServiceCapture([
      [0x20,1,12],[0x30,1,12],[0x40,1,0,1],[0x50,1,12],[0x60,1,1],[0x70,1,1],
    ])));
    expect(decoded.ipFrames.map(f=>f.messageType)).toEqual(['simple-ack','complex-ack','segment-ack','error','reject','abort']);
    const categories=captureTrafficGraph(captureTraffic(decoded,'all','wire',{categories:'message'})).categories.map(c=>c.label);
    expect(categories).toEqual(expect.arrayContaining(['SimpleAck','ComplexAck','SegmentAck','BACnet Error','BACnet Reject','BACnet Abort']));
  });
});
