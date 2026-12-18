import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initSync, decode_mstp_capture } from '../src/lib/capture-decoder/capture_decoder.js';
import { makeIpTrunkCapture, makeIpTrunkCaptureWithOther, makeIpServiceCapture } from './fixtures/ip-trunk-capture.mjs';
import { captureCategory, captureTraffic, captureTrafficGraph, captureScopes } from '../src/lib/capture-analysis';
import { captureDiagram } from '../src/lib/capture-diagram';
import { migrateDiagramProject } from '../src/lib/schema-migrations';
beforeAll(() => initSync({ module: readFileSync(new URL('../src/lib/capture-decoder/capture_decoder_bg.wasm', import.meta.url)) }));
const ip = () => JSON.parse(decode_mstp_capture(makeIpTrunkCapture()));
function serial() { return { decoder:'ot-pcap-processor',version:'0.4.1',totalPackets:4,invalidPackets:0,unsupportedPackets:0,interfaces:[{id:0,linkType:165}],frames:[
  {interface:0,time:0,type:0,source:46,destination:47,length:0},
  {interface:0,time:1,type:1,source:46,destination:84,length:0},
  {interface:0,time:2,type:5,source:46,destination:47,length:20,kind:'request',service:12},
  {interface:0,time:2.1,type:6,source:47,destination:46,length:30,kind:'reply',service:12},
]}; }
function conserve(graph) {
  for(const n of graph.nodes){const incoming=graph.links.filter(l=>l.target===n.id).reduce((s,l)=>s+l.count,0),outgoing=graph.links.filter(l=>l.source===n.id).reduce((s,l)=>s+l.count,0);if(n.stage>0)expect(incoming).toBe(n.count);if(n.stage<2)expect(outgoing).toBe(n.count);expect(n.count).toBeGreaterThan(0);}
  for(const l of graph.links)expect(l.path).not.toMatch(/NaN|Infinity/);
  for(const stage of [0,1,2]){const nodes=graph.nodes.filter(n=>n.stage===stage);for(let i=1;i<nodes.length;i++)expect(nodes[i].y).toBeGreaterThan(nodes[i-1].y+nodes[i-1].height);}
}
describe('observed capture traffic',()=>{
  it('preserves upstream service names through the real WASM decoder into plot categories',()=>{
    const decoded=JSON.parse(decode_mstp_capture(makeIpServiceCapture([
      [0x10,2], [0,5,1,6], [0x30,1,6], [0x10,250], [0,5,2,250],
    ])));
    expect(decoded.ipFrames.map(f=>f.serviceName)).toEqual([
      'unconfirmed_cov_notification', 'atomic_read_file', 'atomic_read_file', 'unknown_unconfirmed_250', 'unknown_confirmed_250',
    ]);
    expect(captureTrafficGraph(captureTraffic(decoded)).categories.map(c=>c.label)).toEqual(expect.arrayContaining([
      'UnconfirmedCOVNotification', 'AtomicReadFile requests', 'AtomicReadFile replies', 'Unconfirmed service 250', 'Service 250 requests',
    ]));
  });
  it('uses upstream names for both transport types while retaining legacy labels and malformed precedence',()=>{
    for(const frame of [{kind:'unconfirmed',service:2,serviceName:'unconfirmed_cov_notification'},
      {kind:'request',service:6,serviceName:'atomic_read_file'}, {kind:'reply',service:6,serviceName:'atomic_read_file'}]) {
      expect(captureCategory(frame)).not.toMatch(/service \d|Service \d/);
      expect(captureCategory({...frame,type:5})).toBe(captureCategory(frame));
      expect(captureCategory({...frame,malformed:true})).toBe('Malformed BACnet APDU');
    }
    expect(captureCategory({kind:'unconfirmed',service:9,serviceName:'utc_time_synchronization'})).toBe('UTCTimeSynchronization');
    expect(captureCategory({kind:'request',service:5,serviceName:'subscribe_cov'})).toBe('SubscribeCOV requests');
    expect(captureCategory({kind:'unconfirmed',service:8,serviceName:'who_is'})).toBe('Who-Is');
    expect(captureCategory({kind:'unconfirmed',service:0,serviceName:'i_am'})).toBe('I-Am');
    expect(captureCategory({kind:'request',service:12})).toBe('ReadProperty requests');
    expect(captureCategory({kind:'request',service:6,serviceName:null})).toBe('Service 6 requests');
  });
  it('hides genuine non-BACnet traffic by default and includes it only on request',()=>{
    const decoded=JSON.parse(decode_mstp_capture(makeIpTrunkCaptureWithOther()));
    expect(decoded.totalPackets).toBe(13);expect(decoded.ipFrames).toHaveLength(12);
    expect(captureTrafficGraph(captureTraffic(decoded)).total).toBe(12);
    const shown=captureTrafficGraph(captureTraffic(decoded,'all','wire',{includeOther:true}));
    expect(shown.total).toBe(13);expect(shown.categories.find(c=>c.label==='Other / not decoded or excluded').count).toBe(1);conserve(shown);
    expect(captureTrafficGraph(captureTraffic(decoded,'ip:0','wire',{includeOther:true})).total).toBe(12);
  });
  it('offers service, family, message and delivery views without changing record totals',()=>{
    const decoded=ip();
    for(const categories of ['service','family','message','delivery']) { const graph=captureTrafficGraph(captureTraffic(decoded,'all','wire',{categories}));expect(graph.total).toBe(12);conserve(graph); }
    const counts=group=>Object.fromEntries(captureTrafficGraph(captureTraffic(decoded,'all','wire',{categories:group})).categories.map(c=>[c.label,c.count]));
    expect(counts('family')).toEqual({'Property reads':8,'BACnet network management':2,'Device / object discovery':2});
    expect(counts('message')).toEqual({'Confirmed requests':4,'Acknowledgments / replies':4,'BACnet network management':2,'Unconfirmed services':2});
    expect(counts('delivery')).toEqual({'Routed unicast':8,'Routed broadcast':2,'Local broadcast':2});
  });
  it('lets users focus on application traffic by hiding MS/TP control frames',()=>{
    const rows=captureTraffic(serial(),'all','wire',{includeControl:false});
    expect(rows.reduce((n,r)=>n+r.count,0)).toBe(2);expect(rows.map(r=>r.category)).toEqual(['ReadProperty requests','ReadProperty replies']);
  });
  it('combines UDP ports by host and uses explicitly labeled address buckets for network groups',()=>{
    const decoded=ip();decoded.ipFrames.push({...decoded.ipFrames[1],outerSource:'10.0.0.2:60000'});decoded.totalPackets++;
    const individual=captureTrafficGraph(captureTraffic(decoded));
    const hosts=captureTrafficGraph(captureTraffic(decoded,'all','wire',{endpointGroup:'host'}));
    expect(hosts.sourceCount).toBeLessThan(individual.sourceCount);expect(hosts.total).toBe(individual.total);conserve(hosts);
    const network=captureTrafficGraph(captureTraffic(decoded,'all','logical',{endpointGroup:'network'}));
    expect(network.nodes.some(n=>n.label==='BACnet network 15')).toBe(true);
    expect(network.nodes.some(n=>n.label==='10.0.0.0/24 (address group)')).toBe(true);expect(network.total).toBe(13);
  });

  it('counts captured requests, replies, discovery and network messages without simulating outcomes',()=>{
    const decoded=ip(),graph=captureTrafficGraph(captureTraffic(decoded));conserve(graph);expect(graph.total).toBe(12);
    expect(Object.fromEntries(graph.categories.map(n=>[n.label,n.count]))).toEqual({'ReadProperty requests':4,'ReadProperty replies':4,'BACnet network messages':2,'I-Am':1,'Who-Is':1});
    expect(graph.categories.some(n=>/completed|timeout|rejected/i.test(n.label))).toBe(false);
  });
  it('keeps MS/TP control frames and service frames distinct and supports interface scopes',()=>{
    const decoded=serial();const graph=captureTrafficGraph(captureTraffic(decoded));conserve(graph);
    expect(graph.categories.map(n=>n.label)).toEqual(expect.arrayContaining(['Token','Poll For Master','ReadProperty requests','ReadProperty replies']));
    expect(captureTraffic(decoded,'ip:0')).toEqual([]);expect(captureTraffic(decoded,'mstp:0')).toHaveLength(4);
    expect(captureScopes(decoded).map(i=>i.id)).toEqual(['all','mstp:0']);
  });
  it('shows routed addresses independently from actual wire senders',()=>{
    const decoded=ip();const wire=captureTraffic(decoded,'all','wire'),logical=captureTraffic(decoded,'all','logical');
    expect(wire.some(r=>r.source==='10.0.0.1:47808')).toBe(true);
    expect(logical.some(r=>r.source==='Network 15 MAC 01')).toBe(true);
    expect(wire.reduce((s,r)=>s+r.count,0)).toBe(logical.reduce((s,r)=>s+r.count,0));
  });
  it('keeps recovered/excluded records in full-capture accounting without inventing per-interface attribution',()=>{
    const bytes=makeIpTrunkCapture(),decoded=JSON.parse(decode_mstp_capture(bytes.subarray(0,bytes.length-5)));
    const graph=captureTrafficGraph(captureTraffic(decoded,'all','wire',{includeOther:true}));expect(graph.total).toBe(12);conserve(graph);
    expect(captureTrafficGraph(captureTraffic(decoded)).total).toBe(11);
    expect(graph.categories.find(n=>n.label==='Other / not decoded or excluded').count).toBe(1);
    expect(captureTrafficGraph(captureTraffic(decoded,'ip:0')).total).toBe(11);
  });
  it('groups endpoints without dropping traffic or colliding with real endpoint labels',()=>{
    const traffic=Array.from({length:80},(_,i)=>({source:i?'Client '+i:'Other sources',destination:'Device '+i,category:'ReadProperty requests',count:i+1,bad:false}));
    for(const limit of [1,15,50,500]){const graph=captureTrafficGraph(traffic,limit);conserve(graph);expect(graph.total).toBe(3240);expect(graph.sourceCount).toBe(80);expect(graph.nodes.filter(n=>n.stage===0).length).toBeLessThanOrEqual(limit+1);}
  });
});
describe('capture diagram inventory',()=>{
  it('generates valid serial devices without fabricating a station from an unanswered PFM probe',()=>{
    const project=captureDiagram(serial(),'trunk.pcap','all');expect(project.subnets).toHaveLength(1);
    expect(project.subnets[0].networkType).toBe('mstp');
    expect(project.subnets[0].devices.flatMap(d=>d.nics[0].addresses.map(a=>a.ip))).toEqual(['46','47']);
    expect(project.physical.enabled).toBe(false);expect(project.paths).toEqual([]);expect(project.infrastructure).toEqual([]);
    expect(migrateDiagramProject(project).subnets[0].devices).toHaveLength(2);
  });
  it('groups observed IPv4 hosts with explicit mask/port uncertainty, omitting broadcasts and unverified serial networks',()=>{
    const decoded=ip(),project=captureDiagram(decoded,'router.pcap','ip:0');
    expect(project.subnets).toHaveLength(1);expect(project.subnets[0].address).toBe('10.0.0.0');
    expect(project.subnets[0].udpPort).toBe('');expect(project.notes).toContain('assumptions');
    expect(project.subnets[0].devices.map(d=>d.nics[0].addresses[0].ip).sort()).toEqual(['10.0.0.1','10.0.0.2','10.0.0.3']);
    expect(project.subnets[0].devices.find(d=>d.name==='Observed 10.0.0.1').notes).toContain('15, 20');
    expect(migrateDiagramProject(project).subnets[0].devices).toHaveLength(3);
    expect(captureDiagram(decoded,'router.pcap','ip:0',16).subnets[0].cidr).toBe(16);
    expect(()=>captureDiagram(decoded,'router.pcap','ip:0',0)).toThrow('prefix');
    expect(()=>captureDiagram(decoded,'router.pcap','mstp:0')).toThrow('No supported device');
  });
});
