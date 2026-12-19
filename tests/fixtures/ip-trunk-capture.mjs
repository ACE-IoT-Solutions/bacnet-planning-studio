// Synthetic BACnet/IP Ethernet capture: one router, two serial networks, both
// traffic directions, discovery and replies. Contains no real customer data.
const u16 = n => [n >> 8 & 255, n & 255];
const read = (invoke, instance = 1) => [0,5,invoke,12,0x0c,0,0,0,instance,0x19,85];
const reply = invoke => [0x30,invoke,12,0x0c,0,0,0,1,0x19,85,0x3e,0x44,0x3f,0x80,0,0,0x3f];
const toNetwork = (network, mac, apdu) => [1,0x24,...u16(network),1,mac,255,...apdu];
const fromNetwork = (network, mac, apdu) => [1,0x08,...u16(network),1,mac,...apdu];
function ethernet(source, destination, npdu, broadcast = false, origin) {
  const bvlc = [0x81,origin ? 4 : broadcast ? 0x0b : 0x0a,...u16(npdu.length + (origin ? 10 : 4)),...(origin ? [...origin,0xba,0xc0] : []),...npdu];
  return ethernetDatagram(source, destination, bvlc);
}
function ethernetDatagram(source, destination, bvlc, ipv6 = false) {
  const udpLength = bvlc.length + 8, ipLength = udpLength + 20;
  return new Uint8Array([
    ...Array(12).fill(0x02),...(ipv6 ? [0x86,0xdd,0x60,0,0,0,...u16(udpLength),17,64,...source,...destination] : [8,0,0x45,0,...u16(ipLength),0,0,0,0,64,17,0,0,...source,...destination]),
    0xba,0xc0,0xba,0xc0,...u16(udpLength),0,0,...bvlc,
  ]);
}
export function makeIpTrunkCapture(options = {}) {
  const router = [10,0,0,1], client = [10,0,0,2], server = [10,0,0,3], broadcast = [255,255,255,255];
  const records = [
    [0,ethernet(options.forwarded ? [10,0,0,9] : router,broadcast,[1,0x80,1,0,15,0,20],true,options.forwarded ? router : undefined)],
    [1,ethernet(client,router,toNetwork(15,1,read(1)))],
    [1.05,ethernet(router,client,fromNetwork(15,1,reply(1)))],
    [2,ethernet(client,router,toNetwork(20,2,read(2)))],
    [2.05,ethernet(router,client,fromNetwork(20,2,reply(2)))],
    [3,ethernet(client,router,toNetwork(15,1,read(3)))],
    [3.05,ethernet(router,client,fromNetwork(15,1,reply(3)))],
    [4,ethernet(client,broadcast,[1,0x20,255,255,0,255,0x10,8],true)],
    [5,ethernet(router,server,fromNetwork(15,1,read(4,2)))],
    [5.05,ethernet(server,router,toNetwork(15,1,reply(4)))],
    [6,ethernet(router,broadcast,[1,0x28,255,255,0,0,15,1,1,255,0x10,0,0xc4,2,0,0x3a,0x99,0x22,1,0xe0,0x91,3,0x21,7],true)],
    [10,ethernet(router,broadcast,[1,0x80,1,0,15,0,20],true)],
  ];
  return captureRecords(records);
}
export function makeIpServiceCapture(apdus) {
  return captureRecords(apdus.map((apdu, i) => [i, ethernet([10,0,0,2], [10,0,0,1], [1,0,...apdu])]));
}
export function makeBvlcCapture(datagrams, ipv6 = false) {
  const source = ipv6 ? [0x20,1,0xd,0xb8,...Array(11).fill(0),2] : [10,0,0,2];
  const destination = ipv6 ? [0x20,1,0xd,0xb8,...Array(11).fill(0),1] : [10,0,0,1];
  return captureRecords(datagrams.map((data,i) => [i, ethernetDatagram(source,destination,data,ipv6)]));
}
function captureRecords(records) {
  const bytes = new Uint8Array(24 + records.reduce((n,[,p]) => n + 16 + p.length,0)), view = new DataView(bytes.buffer);
  bytes.set([0xd4,0xc3,0xb2,0xa1,2,0,4,0]); view.setUint32(16,65535,true); view.setUint32(20,1,true);
  let offset = 24;
  for (const [time,p] of records) {
    view.setUint32(offset,Math.floor(time),true); view.setUint32(offset + 4,Math.round(time % 1 * 1e6),true);
    view.setUint32(offset + 8,p.length,true); view.setUint32(offset + 12,p.length,true); bytes.set(p,offset + 16); offset += 16 + p.length;
  }
  return bytes;
}


export function makeIpTrunkPcapng() {
  const pcap = makeIpTrunkCapture(), view = new DataView(pcap.buffer), records = [];
  for (let offset = 24; offset < pcap.length;) {
    const length = view.getUint32(offset + 8,true);
    records.push({ seconds: view.getUint32(offset,true), micros: view.getUint32(offset + 4,true), data: pcap.slice(offset + 16,offset + 16 + length) });
    offset += 16 + length;
  }
  const blocks = [];
  const block = (type, body) => { const b = new Uint8Array(12 + Math.ceil(body.length / 4) * 4), v = new DataView(b.buffer); v.setUint32(0,type,true); v.setUint32(4,b.length,true); b.set(body,8); v.setUint32(b.length - 4,b.length,true); blocks.push(b); };
  for (const [section,resolution] of [[0,6],[1,9]]) {
    block(0x0a0d0d0a,new Uint8Array([0x4d,0x3c,0x2b,0x1a,1,0,0,0,...Array(8).fill(255)]));
    block(1,new Uint8Array([1,0,0,0,255,255,0,0,9,0,1,0,resolution,0,0,0,0,0,0,0]));
    for (const r of records.slice(section * 6,section * 6 + 6)) {
      const body = new Uint8Array(20 + r.data.length), v = new DataView(body.buffer);
      const ticks = BigInt(r.seconds) * 10n ** BigInt(resolution) + BigInt(r.micros) * (resolution === 9 ? 1000n : 1n);
      v.setUint32(4,Number(ticks >> 32n),true); v.setUint32(8,Number(ticks & 0xffffffffn),true); v.setUint32(12,r.data.length,true); v.setUint32(16,r.data.length,true); body.set(r.data,20); block(6,body);
    }
  }
  const bytes = new Uint8Array(blocks.reduce((n,b) => n + b.length,0)); let offset = 0;
  for (const b of blocks) { bytes.set(b,offset); offset += b.length; }
  return bytes;
}

// A genuine non-BACnet Ethernet ARP request appended to the BACnet/IP sample.
export function makeIpTrunkCaptureWithOther() {
  const original = makeIpTrunkCapture();
  const arp = new Uint8Array([...Array(6).fill(255),2,2,2,2,2,2,8,6,0,1,8,0,6,4,0,1,2,2,2,2,2,2,10,0,0,2,0,0,0,0,0,0,10,0,0,1]);
  const bytes = new Uint8Array(original.length + 16 + arp.length), view = new DataView(bytes.buffer);
  bytes.set(original); view.setUint32(original.length, 12, true); view.setUint32(original.length + 8, arp.length, true); view.setUint32(original.length + 12, arp.length, true); bytes.set(arp, original.length + 16); return bytes;
}
