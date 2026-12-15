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
  it('uses 0.4.0 and distinguishes a valid token from corrupt bytes', () => {
    const token = [0x55,0xff,0,47,46,0,0,0xbb];
    const decoded = JSON.parse(decode_mstp_capture(pcap(token)));
    expect(decoded.version).toBe('0.4.0'); expect(decoded.frames).toHaveLength(1);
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
    expect(decoded.invalidPackets).toBe(1);
    expect(decoded.frames).toHaveLength(1);
  });
  it('distinguishes incomplete container records from a truncated packet payload', () => {
    for (const bytes of [makeIpTrunkCapture(), makeIpTrunkPcapng()]) {
      expect(() => decode_mstp_capture(bytes.subarray(0, bytes.length - 5))).toThrow();
    }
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
