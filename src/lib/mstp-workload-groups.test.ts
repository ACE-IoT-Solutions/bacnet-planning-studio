import { describe, expect, it } from 'vitest';
import { groupCaptureSchedule, mstpWorkloadGroups, mstpWorkloadSummary } from './mstp-workload-groups';
import { inferMstpCapture, type CaptureFrame, type DecodedCapture } from './mstp-capture';
import { calculateMstpThroughput } from './mstp-throughput';
import { parseMstpConfig } from './mstp-config';

function capture(): DecodedCapture {
  const frames: CaptureFrame[] = [
    { time: 0, interface: 0, type: 0, source: 1, destination: 2, length: 0 },
    { time: .1, interface: 0, type: 0, source: 2, destination: 0, length: 0 },
  ];
  let invoke = 0;
  const add = (time: number, source: number, destination: number, service: number, signature: string, bytes = 11) => {
    frames.push({ time, interface: 0, type: 5, source, destination, length: bytes + 2, kind: 'request', invoke: invoke++, service, signature, apduBytes: bytes, npduBytes: 2 });
    frames.push({ time: time + .01, interface: 0, type: 6, source: destination, destination: source, length: 22, kind: 'reply', invoke: invoke - 1, service, apduBytes: 20, npduBytes: 2 });
  };
  add(1, 1, 0, 12, 'AI1 PV'); add(3, 1, 0, 12, 'AI1 PV');
  add(2, 2, 0, 12, 'AI2 PV', 13); add(4, 2, 0, 12, 'AI2 PV', 13);
  add(5, 1, 0, 15, 'AO1 PV'); // one-off write
  add(6, 1, 0, 15, 'AO2 PV'); // another one-off write
  frames.push({ time: 10, interface: 0, type: 0, source: 0, destination: 1, length: 0 });
  return { decoder: 'ot-pcap-processor', version: '0.4.0', totalPackets: frames.length, invalidPackets: 0, unsupportedPackets: 0, interfaces: [{ id: 0, linkType: 165 }], frames };
}
const options = { interfaceId: 0, baudRate: 38400, intervalStatistic: 'mean' as const, includeSingletons: true, repeat: true };

describe('heuristic capture workload groups', () => {
  it('defaults to grouping different properties, sizes and stations into service/direction families', () => {
    const { config } = inferMstpCapture(capture(), 'capture.pcap', 'a'.repeat(64), options);
    const groups = mstpWorkloadGroups(config.input.schedulers);
    expect(groups).toHaveLength(2); expect(config.input.schedulers).toHaveLength(4);
    expect(groups[0].members.map(s => s.sourceId)).toEqual([1, 2]);
    expect(mstpWorkloadSummary(groups[0], config.input.devices, 10)).toMatchObject({ sources: 2, requestBytes: '11–13', requests: 10, requestsPerSecond: 1 });
    expect(groups[1].members.map(s => s.runs)).toEqual([1, 1]);
    expect(mstpWorkloadSummary(groups[1], config.input.devices, 10).requests).toBe(2);
  });
  it('preserves the complete simulation, including sizes, queues and single-run behavior', () => {
    const grouped = inferMstpCapture(capture(), 'capture.pcap', 'a'.repeat(64), options).config;
    const detailed = inferMstpCapture(capture(), 'capture.pcap', 'a'.repeat(64), { ...options, grouping: 'detailed' }).config;
    expect(detailed.input.schedulers.every(s => s.captureGroup === undefined)).toBe(true);
    expect(calculateMstpThroughput(grouped.input)).toEqual(calculateMstpThroughput(detailed.input));
    const restored = parseMstpConfig(JSON.parse(JSON.stringify(grouped)));
    expect(mstpWorkloadGroups(restored.input.schedulers)).toEqual(mstpWorkloadGroups(grouped.input.schedulers));
  });
  it('keeps external ingress separate and retains different discovery response lists within a family', () => {
    const { config } = inferMstpCapture(capture(), 'capture.pcap', 'a'.repeat(64), options);
    const a = { ...config.input.schedulers[0], id: 10, sourceEndpoint: 'external' as const, service: 'who-is' as const, whoIsReplyMacs: [1], sourceId: 0 };
    const b = { ...a, id: 11, whoIsReplyMacs: [] };
    const c = { ...a, id: 12, sourceEndpoint: 'local' as const, sourceId: 1 };
    [a,b,c].forEach(s => groupCaptureSchedule(s, config.input.devices));
    expect(mstpWorkloadGroups([a,b,c])).toHaveLength(2);
    expect(mstpWorkloadGroups([a,b,c])[0].members.map(s => s.whoIsReplyMacs)).toEqual([[1], []]);
  });
  it('counts finite and disabled schedules correctly, and ungrouping leaves their traffic untouched', () => {
    const { config } = inferMstpCapture(capture(), 'capture.pcap', 'a'.repeat(64), options);
    const group = mstpWorkloadGroups(config.input.schedulers)[0];
    group.members[0].enabled = false;
    expect(mstpWorkloadSummary(group, config.input.devices, 10)).toMatchObject({ enabled: 1, requests: 5 });
    const before = calculateMstpThroughput(config.input);
    group.members.forEach(s => delete s.captureGroup);
    expect(calculateMstpThroughput(config.input)).toEqual(before);
    expect(mstpWorkloadGroups(config.input.schedulers)).toHaveLength(3);
  });
});
