import { describe, expect, it } from 'vitest';
import { inferMstpCapture, type CaptureFrame, type DecodedCapture, type CaptureOptions } from './mstp-capture';
import { parseMstpConfig } from './mstp-config';
import { calculateMstpThroughput } from './mstp-throughput';

const options: CaptureOptions = { interfaceId: 0, baudRate: 38400, intervalStatistic: 'mean', includeSingletons: true, repeat: true };
const frame = (time: number, values: Partial<CaptureFrame>): CaptureFrame => ({ time, interface: 0, type: 0, source: 1, destination: 2, length: 0, ...values });
const request = (time: number, invoke: number, signature = 'AI 1 PV') => frame(time, { type: 5, kind: 'request', service: 12, invoke, signature, apduBytes: 11, npduBytes: 2, length: 13 });
const reply = (time: number, invoke: number) => frame(time, { type: 6, source: 2, destination: 1, kind: 'reply', service: 12, invoke, apduBytes: 17, npduBytes: 2, length: 19 });
function infer(frames: CaptureFrame[], changes: Partial<CaptureOptions> = {}) {
  const decoded: DecodedCapture = { decoder: 'ot-pcap-processor', version: '0.4.0', totalPackets: frames.length, invalidPackets: 0, unsupportedPackets: 0, interfaces: [{ id: 0, linkType: 165 }], frames };
  return inferMstpCapture(decoded, 'test.pcap', 'a'.repeat(64), { ...options, ...changes });
}

describe('capture workload inference', () => {
  it('does not infer token visits, PFM wraps or retries across skipped records', () => {
    const { evidence } = infer([
      frame(0, { type: 1, source: 1, destination: 127, captureEpoch: 0 }),
      frame(.1, { destination: 2, captureEpoch: 0 }),
      { ...request(1, 1), source: 2, destination: 1, captureEpoch: 0 },
      frame(3, { type: 1, source: 1, destination: 0, captureEpoch: 1 }),
      { ...request(4, 1), source: 2, destination: 1, captureEpoch: 1 },
      { ...reply(4.1, 1), source: 1, destination: 2, captureEpoch: 1 },
    ]);
    expect(evidence.nodes.find(n => n.mac === 2)?.maxInfoFramesLowerBound).toBe(1);
    expect(evidence.nodes.find(n => n.mac === 1)?.maxMasterWrap).toBeNull();
    expect(evidence.requests).toBe(2); expect(evidence.retries).toBe(0);
  });
  it('retains recovery diagnostics in saved capture evidence without changing usable workloads', () => {
    const frames = [frame(0, {}), request(1, 1), reply(1.1, 1), request(3, 2), reply(3.1, 2)];
    const baseline = infer(frames);
    const recovered = inferMstpCapture({ decoder: 'ot-pcap-processor', version: '0.4.1', totalPackets: 7,
      invalidPackets: 0, unsupportedPackets: 2, skippedPackets: 2,
      skipReasons: { 'truncated capture record': 1, 'invalid capture record': 1 }, captureStoppedEarly: true,
      interfaces: [{ id: 0, linkType: 165 }], frames }, 'test.pcap', 'a'.repeat(64), options);
    expect(recovered.config.input).toEqual(baseline.config.input);
    expect(recovered.evidence.warnings).toContainEqual(expect.stringContaining('skipped 2 damaged packet'));
    expect(recovered.evidence.warnings).toContainEqual(expect.stringContaining('1 truncated capture record'));
    expect(recovered.evidence.warnings).toContainEqual(expect.stringContaining('number of remaining packets is unknown'));
    expect(parseMstpConfig(JSON.parse(JSON.stringify(recovered.config))).capture).toEqual(recovered.evidence);
  });
  it('separates property batches, deduplicates unresolved retries and matches response sizes', () => {
    const { config, evidence } = infer([frame(0, {}), request(1, 1), request(1.2, 1), reply(1.3, 1), request(3, 2), reply(3.1, 2), request(4, 3, 'AI 2 PV'), reply(4.1, 3), frame(10, { source: 2, destination: 1 })]);
    expect(evidence.retries).toBe(1); expect(config.input.schedulers).toHaveLength(2);
    expect(config.input.schedulers[0]).toMatchObject({ intervalSeconds: 2, responseBytes: 17 });
    expect(config.input.schedulers[1].runs).toBe(1);
    expect(parseMstpConfig(JSON.parse(JSON.stringify(config))).capture).toEqual(evidence);
  });
  it('uses mean or median, includes/excludes one-offs, and phases continuous workloads into the sample', () => {
    const frames = [frame(0, {}), request(100, 1), reply(100.1, 1), request(102, 2), reply(102.1, 2), request(104, 3), reply(104.1, 3), request(114, 4), reply(114.1, 4), request(116, 5, 'one-off')];
    expect(infer(frames).config.input.schedulers[0].intervalSeconds).toBeCloseTo(14 / 3);
    const result = infer(frames, { intervalStatistic: 'median', includeSingletons: false });
    expect(result.config.input.schedulers).toHaveLength(1); expect(result.config.input.schedulers[0]).toMatchObject({ intervalSeconds: 2, startSeconds: 0 });
    expect(result.evidence.workloads[0].firstSeconds).toBe(100);
  });
  it('preserves routed endpoints, never assigns a remote I-Am identity to its router, and bounds discovery replies', () => {
    const remote = { network: 1100, mac: '7f000001bac0' };
    const { config, evidence } = infer([frame(0, {}), frame(.1, { type: 0, source: 0, destination: 1 }),
      frame(1, { type: 6, source: 0, destination: 255, kind: 'unconfirmed', service: 0, logicalSource: remote, deviceInstance: 500, vendorId: 7, apduBytes: 20, npduBytes: 12 }),
      frame(2, { type: 6, source: 1, destination: 255, kind: 'unconfirmed', service: 8, logicalDestination: { network: 65535, mac: '' }, signature: '500..500', whoIsLow: 500, whoIsHigh: 500, apduBytes: 8, npduBytes: 6 }),
      frame(3, { type: 6, source: 1, destination: 255, kind: 'unconfirmed', service: 8, logicalDestination: { network: 65535, mac: '' }, signature: '600..600', whoIsLow: 600, whoIsHigh: 600, apduBytes: 8, npduBytes: 6 }),
      { ...request(4, 1), source: 1, destination: 0, logicalDestination: remote }, frame(6, {})]);
    expect(evidence.nodes.find(n => n.mac === 0)).toMatchObject({ router: true, instance: null });
    expect(config.input.schedulers[0].whoIsReplyMacs).toEqual([0]); expect(config.input.schedulers[1].whoIsReplyMacs).toEqual([]);
    expect(config.input.schedulers[2]).toMatchObject({ targetMode: 'external', targetMac: 0 });
    expect(calculateMstpThroughput(config.input).valid).toBe(true);
  });
  it('ignores unanswered PFM probes as nodes and retains Max Master/MIF lower bounds', () => {
    const { evidence } = infer([frame(0, {}), request(1, 1), request(1.1, 2), frame(2, { type: 1, destination: 127 }), frame(3, { type: 1, destination: 0 })]);
    expect(evidence.nodes.map(n => n.mac)).toEqual([1,2]);
    expect(evidence.nodes[0]).toMatchObject({ maxInfoFramesLowerBound: 1, maxMasterLowerBound: 127, maxMasterWrap: 127 });
    expect(evidence.nodes[1].maxInfoFramesLowerBound).toBe(1); // requests were not sent by the observed holder
  });
  it('recognizes Reply Postponed without splitting one periodic workload into separate reply modes', () => {
    const { config, evidence } = infer([frame(0, {}), request(1, 1), frame(1.1, { type: 7, source: 2, destination: 1 }), reply(1.5, 1), request(3, 2), reply(3.1, 2), frame(5, { source: 2, destination: 1 })]);
    expect(config.input.schedulers).toHaveLength(1); expect(config.input.schedulers[0].replyMode).toBe('postponed');
    expect(evidence.workloads[0]).toMatchObject({ count: 2, postponed: 1, meanIntervalSeconds: 2 });
    expect(evidence.workloads[0].meanResponseMs).toBeCloseTo(300);
    expect(config.input.devices[1].responseDelayMs).toBeNull();
  });
});
