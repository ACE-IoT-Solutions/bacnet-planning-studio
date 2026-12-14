import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initSync, decode_mstp_capture } from '../src/lib/capture-decoder/capture_decoder.js';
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
});
