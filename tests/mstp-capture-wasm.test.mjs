import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initSync, decode_mstp_capture } from '../src/lib/capture-decoder/capture_decoder.js';
import { makeIpTrunkCapture, makeIpTrunkPcapng } from './fixtures/ip-trunk-capture.mjs';
beforeAll(() => initSync({ module: readFileSync(new URL('../src/lib/capture-decoder/capture_decoder_bg.wasm', import.meta.url)) }));
// Minimal independent PCAP writer; the fixed token is from a known wire example.
function pcap(packet) {
  const b = new Uint8Array(40 + packet.length), view = new DataView(b.buffer);
  b.set([0xd4,0xc3,0xb2,0xa1,2,0,4,0]); view.setUint32(16, 65535, true); view.setUint32(20, 165, true);
  view.setUint32(24, 7, true); view.setUint32(32, packet.length, true); view.setUint32(36, packet.length, true); b.set(packet, 40); return b;
}
describe('published processor WASM boundary', () => {
  it('uses 0.4.1 and distinguishes a valid token from corrupt bytes', () => {
    const token = [0x55,0xff,0,47,46,0,0,0xbb];
    const decoded = JSON.parse(decode_mstp_capture(pcap(token)));
    expect(decoded.version).toBe('0.4.1'); expect(decoded.frames).toHaveLength(1);
    expect(decoded.frames[0]).toMatchObject({ type: 0, source: 46, destination: 47, time: 7 });
    token[7] ^= 1;
    const corrupt = JSON.parse(decode_mstp_capture(pcap(token)));
    expect(corrupt.invalidPackets).toBe(1); expect(corrupt.frames).toHaveLength(0);
  });
  it('rejects malformed capture containers', () => expect(() => decode_mstp_capture(new Uint8Array([1,2,3]))).toThrow());
  it('skips a snaplen-truncated IP packet and continues decoding later records', () => {
    const bytes = makeIpTrunkCapture(), view = new DataView(bytes.buffer);
    const firstLength = view.getUint32(32, true), offset = 40 + firstLength;
    const originalLength = view.getUint32(offset + 8, true), capturedLength = 30;
    const clipped = new Uint8Array(bytes.length - originalLength + capturedLength);
    clipped.set(bytes.subarray(0, offset + 16 + capturedLength));
    clipped.set(bytes.subarray(offset + 16 + originalLength), offset + 16 + capturedLength);
    new DataView(clipped.buffer).setUint32(offset + 8, capturedLength, true);
    const decoded = JSON.parse(decode_mstp_capture(clipped));
    expect(decoded.totalPackets).toBe(12);
    expect(decoded.ipFrames).toHaveLength(11);
    expect(decoded.unsupportedPackets).toBe(1);
    expect(decoded.ipFrames.at(-1).time).toBe(10);
  });
  it('reports a truncated serial frame as invalid without losing subsequent packets', () => {
    const token = [0x55,0xff,0,47,46,0,0,0xbb], short = pcap(token.slice(0, 5));
    new DataView(short.buffer).setUint32(36, token.length, true);
    const good = pcap(token), bytes = new Uint8Array(short.length + good.length - 24);
    bytes.set(short); bytes.set(good.subarray(24), short.length);
    const decoded = JSON.parse(decode_mstp_capture(bytes));
    expect(decoded.totalPackets).toBe(2);
    expect(decoded.skippedPackets).toBe(1);
    expect(decoded.skipReasons).toEqual({ 'truncated captured packet': 1 });
    expect(decoded.frames).toHaveLength(1);
    expect(decoded.frames[0].captureEpoch).toBe(1);
  });
  it('retains preceding packets and reports a truncated final record for PCAP and PCAPNG', () => {
    for (const bytes of [makeIpTrunkCapture(), makeIpTrunkPcapng()]) {
      const decoded = JSON.parse(decode_mstp_capture(bytes.subarray(0, bytes.length - 5)));
      expect(decoded.ipFrames).toHaveLength(11);
      expect(decoded.totalPackets).toBe(12);
      expect(decoded.skippedPackets).toBe(1);
      expect(decoded.skipReasons).toEqual({ 'truncated capture record': 1 });
      expect(decoded.captureStoppedEarly).toBe(false);
    }
  });
  it('continues past a malformed PCAP record without shifting later packet metadata', () => {
    const original = makeIpTrunkCapture(), baseline = JSON.parse(decode_mstp_capture(original));
    const bytes = original.slice(), view = new DataView(bytes.buffer);
    const offset = 40 + view.getUint32(32, true);
    view.setUint32(offset + 4, 1_000_000, true); // invalid microsecond timestamp
    const decoded = JSON.parse(decode_mstp_capture(bytes));
    expect(decoded.ipFrames).toEqual(baseline.ipFrames.filter((_, i) => i !== 1).map((f, i) => ({ ...f, captureEpoch: i === 0 ? 0 : 1 })));
    expect(decoded.skippedPackets).toBe(1);
    expect(decoded.skipReasons).toEqual({ 'invalid capture record': 1 });
  });
  it('recovers unknown interfaces and broken packet blocks without losing later PCAPNG sections', () => {
    const original = makeIpTrunkPcapng(), baseline = JSON.parse(decode_mstp_capture(original));
    for (const damage of ['interface', 'trailer']) {
      const bytes = original.slice(), view = new DataView(bytes.buffer);
      let seen = 0;
      for (let offset = 0; offset < bytes.length; offset += view.getUint32(offset + 4, true)) {
        if (view.getUint32(offset, true) !== 6 || ++seen !== 2) continue;
        if (damage === 'interface') view.setUint32(offset + 8, 99, true);
        else view.setUint32(offset + view.getUint32(offset + 4, true) - 4, 0, true);
        break;
      }
      const decoded = JSON.parse(decode_mstp_capture(bytes));
      expect(decoded.ipFrames).toEqual(baseline.ipFrames.filter((_, i) => i !== 1).map((f, i) => ({ ...f, captureEpoch: i === 0 ? 0 : 1 })));
      expect(decoded.skippedPackets).toBe(1);
      expect(decoded.skipReasons).toEqual({ [damage === 'interface' ? 'unknown capture interface' : 'invalid capture record']: 1 });
      expect(decoded.captureStoppedEarly).toBe(false);
    }
  });
  it('retains earlier traffic and flags an untrustworthy PCAPNG boundary', () => {
    const bytes = makeIpTrunkPcapng(), view = new DataView(bytes.buffer);
    let seen = 0;
    for (let offset = 0; offset < bytes.length; offset += view.getUint32(offset + 4, true)) {
      if (view.getUint32(offset, true) !== 6 || ++seen !== 4) continue;
      view.setUint32(offset + 4, 10, true); break;
    }
    const decoded = JSON.parse(decode_mstp_capture(bytes));
    expect(decoded.ipFrames).toHaveLength(3);
    expect(decoded.skippedPackets).toBe(1);
    expect(decoded.captureStoppedEarly).toBe(true);
  });
  it('decodes Ethernet BACnet/IP routes, frame sizes, identities and network advertisements through the published processor', () => {
    const decoded = JSON.parse(decode_mstp_capture(makeIpTrunkCapture()));
    expect(decoded.frames).toHaveLength(0);
    expect(decoded.ipFrames).toHaveLength(12); expect(decoded.unsupportedPackets).toBe(0);
    expect(decoded.ipInterfaces).toEqual([{ id: 0, section: 0, interface: 0, linkType: 1 }]);
    expect(decoded.ipFrames[0]).toMatchObject({ kind: 'network', announcedNetworks: [15,20], originEndpoint: '10.0.0.1:47808', broadcastDelivery: true });
    expect(decoded.ipFrames[1]).toMatchObject({ kind: 'request', service: 12, apduBytes: 11, npduBytes: 7, destinationAddress: { network: 15, mac: '01' }, outerDestination: '10.0.0.1:47808' });
    expect(decoded.ipFrames[2]).toMatchObject({ kind: 'reply', time: 1.05, sourceAddress: { network: 15, mac: '01' } });
    expect(decoded.ipFrames[10]).toMatchObject({ deviceInstance: 15001, vendorId: 7, sourceAddress: { network: 15, mac: '01' } });
  });
  it('keeps PCAPNG sections/interfaces separate and honors timestamp resolution changes', () => {
    const decoded = JSON.parse(decode_mstp_capture(makeIpTrunkPcapng()));
    expect(decoded.ipFrames).toHaveLength(12);
    expect(decoded.ipInterfaces).toEqual([{ id: 0, section: 0, interface: 0, linkType: 1 }, { id: 1, section: 1, interface: 0, linkType: 1 }]);
    expect(decoded.ipFrames[5]).toMatchObject({ interface: 0, time: 3 });
    expect(decoded.ipFrames[6]).toMatchObject({ interface: 1, time: 3.05 });
    expect(decoded.ipFrames[11].time).toBe(10);
  });
  it('uses the embedded original router in forwarded BVLL announcements rather than the forwarding BBMD', () => {
    const decoded = JSON.parse(decode_mstp_capture(makeIpTrunkCapture({ forwarded: true })));
    expect(decoded.ipFrames[0]).toMatchObject({ outerSource: '10.0.0.9:47808', originEndpoint: '10.0.0.1:47808', sourceAddress: { network: null, mac: '0a000001bac0' }, announcedNetworks: [15,20] });
  });

});
