import { describe, expect, it } from 'vitest';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import { createMstpScheduler } from './mstp-schedulers';
import { createArc156Settings, mstpStandardTiming, arc156StandardTiming } from './serial-timing';
import { DEVICE_TIMING_SEEDS, responseTiming, timingStatistics } from './device-timing';
import { parseMstpConfig } from './mstp-config';

function config(arc = true): MstpThroughputInput {
  return { protocol: arc ? 'arc156' : 'mstp', arc156: createArc156Settings(), baudRate: arc ? 156250 : 38400,
    maxMaster: 3, maxInfoFrames: 10, confirmed: true, requestBytes: 20, responseBytes: 60, npduBytes: 2,
    replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 2, queueDepth: 100, timeoutMs: 1000,
    timeoutScope: 'transaction', devices: Array.from({ length: 3 }, (_, i) => ({ id: i, name: `Station ${i}`, mac: i + 1,
      kind: i === 0 ? 'router' : 'device', role: i === 0 ? 'poller' : 'listener', targetMac: i === 0 ? 2 : 1, pollsPerSecond: 1, maxInfoFrames: null })),
    schedulers: [{ ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 2, runs: 1 }] };
}
function run(input = config()) {
  const result = calculateMstpThroughput(input);
  if (!result.valid) throw new Error(result.errors.join('\n'));
  for (const t of result.queue.targets) expect(t.offered).toBe(t.completed + t.rejected + t.expiredWaiting + t.expiredInFlight + t.waiting + t.inFlight);
  expect(result.queue.offered).toBe(result.queue.completed + result.queue.rejected + result.queue.timedOut + result.queue.pending);
  expect(result.queue.wireBusyMs).toBeLessThanOrEqual(result.queue.sampleSeconds * 1000 + .0001);
  return result;
}

describe('ARC156 and device timing models', () => {
  it('queues ARC156 replies on their own station while MS/TP replies bypass it', () => {
    const arc = run(), mstp = run(config(false));
    expect(arc.queue.scheduled.completed).toBe(1);
    expect(arc.queue.dataFrames).toBe(2);
    expect(arc.queue.devices[1].responses.sent).toBe(1);
    expect(arc.queue.devices[1].peakDepth).toBe(1);
    expect(mstp.queue.devices[1].peakDepth).toBe(0);
    expect(arc.queue.rotation.meanMs!).toBeLessThan(mstp.queue.rotation.meanMs!);
  });
  it('keeps an idle ARC156 ring rotating without inventing application traffic', () => {
    const input = config(); input.schedulers = [];
    const result = run(input);
    expect(result.queue.offered).toBe(0);
    expect(result.queue.dataFrames).toBe(0);
    expect(result.queue.rotation.meanMs!).toBeGreaterThan(0);
    expect(result.queue.rotation.meanMs!).toBeLessThan(5);
    expect(result.queue.wireBusyMs).toBeGreaterThan(0);
  });
  it('uses ARC156 broadcast address zero and sends each I-Am on its own token visit', () => {
    const input = config(); input.schedulers = [{ ...createMstpScheduler(1, 0, 'who-is'), runs: 1 }];
    const result = run(input);
    expect(result.queue.scheduled.completed).toBe(1);
    expect(result.queue.discovery.sent).toBe(2);
    expect(result.queue.dataFrames).toBe(3);
    expect(result.queue.targets.every(t => t.targetMac === 0)).toBe(true);
  });
  it('forwards external reads and returns the router reply through its own queue', () => {
    const input = config(); input.devices[1].role = 'poller';
    Object.assign(input.schedulers![0], { sourceId: 1, targetMode: 'external', targetMac: 1, externalReplyDelayMs: 20 });
    const result = run(input), router = result.queue.devices[0];
    expect(result.queue.scheduled.completed).toBe(1);
    expect(router.router.egressForwarded).toBe(1);
    expect(router.router.forwardingInFlight).toBe(0);
    expect(router.router.meanForwarding).toBeGreaterThan(0);
    expect(router.responses.sent).toBe(1);
    expect(router.packetsSent).toBe(1);
    expect(router.peakDepth).toBe(1);
  });
  it('lets tokens circulate during processing and requires a later visit for the reply', () => {
    const a = config(); a.devices[1].responseDelayMs = 100;
    const arc = run(a);
    expect(arc.queue.scheduled.meanLatencyMs!).toBeGreaterThan(100);
    expect(arc.queue.rotation.maxMs!).toBeLessThan(20);
    const m = config(false); m.devices[1].responseDelayMs = 100;
    expect(run(m).queue.rotation.maxMs!).toBeGreaterThan(100);
  });
  it('continues arrivals/deadlines through overlapping reconfigurations without double-counting downtime', () => {
    const input = config(); input.schedulers![0].runs = null; input.schedulers![0].intervalSeconds = .05;
    input.timeoutMs = 100;
    input.arc156!.reconfigurations = [{ id: 1, startSeconds: .2, durationSeconds: .5, reason: 'restart' }, { id: 2, startSeconds: .5, durationSeconds: .5, reason: 'ring rebuild' }];
    const result = run(input);
    expect(result.queue.reconfiguration.downtimeMs).toBeCloseTo(800);
    expect(result.queue.reconfiguration.events).toBe(2);
    expect(result.queue.scheduled.expiredWaiting).toBeGreaterThan(0);
    expect(result.queue.rotation.maxMs!).toBeGreaterThan(700);
    expect(result.queue.scheduled.completed).toBeGreaterThan(0);
  });
  it('honors full-window outages and link response timeouts independently of the application deadline', () => {
    const input = config(); input.schedulers![0].runs = null; input.schedulers![0].intervalSeconds = .05; input.timeoutMs = 50;
    input.arc156!.reconfigurations = [{ id: 1, startSeconds: 0, durationSeconds: 3, reason: 'restart' }];
    const down = run(input);
    expect(down.queue.dataFrames).toBe(0);
    expect(down.queue.timedOut).toBeGreaterThan(0);
    input.arc156!.reconfigurations = []; input.arc156!.unresponsiveEvery = 1;
    const missing = run(input);
    expect(missing.queue.scheduled.completed).toBe(0);
    expect(missing.queue.devices[0].linkTimeouts).toBeGreaterThan(0);
    expect(missing.queue.timedOut).toBeGreaterThan(0);
    expect(missing.queue.dataFrames).toBe(0); // FBE gets no ACK, so no application packet is sent
  });
  it('shares finite ARC156 queues between initiated traffic and application replies', () => {
    const input = config(); input.devices[1].role = 'poller'; input.queueDepth = 1; input.timeoutMs = 100;
    input.schedulers = [{ ...createMstpScheduler(1, 0, 'read-property-multiple'), targetMode: 'single', targetMac: 2, intervalSeconds: .01 },
      { ...createMstpScheduler(2, 1, 'read-property-multiple'), targetMode: 'single', targetMac: 1, intervalSeconds: .01 }];
    const result = run(input);
    expect(result.queue.devices.reduce((sum, d) => sum + d.responses.rejected, 0)).toBeGreaterThan(0);
    expect(result.queue.devices.every(d => d.peakDepth <= 1)).toBe(true);
    expect(result.queue.scheduled.expiredInFlight).toBeGreaterThan(0);
  });
  it('uses ARC156 addresses without MS/TP Max Master/PFM behavior and rejects non-token responders', () => {
    const input = config(); input.devices[2].mac = 200;
    const result = run(input);
    expect(result.emptyAddresses).toBe(0);
    expect(result.maintenanceMs).toBe(0);
    input.devices[2].role = 'responder';
    expect(calculateMstpThroughput(input).errors.join(' ')).toContain('ARC156 replies also need the token');
  });
  it('separates standards bounds and midpoint from measured mean/median and applies only service-specific processing records', () => {
    expect(mstpStandardTiming('minimum')).toEqual({ replyDelayMs: 0, tokenUseDelayMs: 0, usageTimeoutMs: 20, replyStartTimeoutMs: 255 });
    expect(mstpStandardTiming('maximum').replyStartTimeoutMs).toBe(300);
    expect(mstpStandardTiming('midpoint').replyDelayMs).toBe(125);
    expect(arc156StandardTiming('maximum').linkTimeoutMs).toBeCloseTo(1.2416);
    const input = config(false); input.deviceProfiles = structuredClone(DEVICE_TIMING_SEEDS);
    const target = input.devices[1]; target.profileId = 'schneider-mnb1000';
    expect(responseTiming(input, target, 'read-property').delayMs).toBe(43);
    expect(responseTiming(input, target, 'read-property-multiple').fallback).toBe(true);
    const r = input.deviceProfiles.find(p => p.id === target.profileId)!.records[0]; r.samplesMs = [2, 4, 9]; r.evidence = 'observed';
    target.timingStatistic = 'mean'; expect(responseTiming(input, target, 'read-property').delayMs).toBe(5);
    target.timingStatistic = 'median'; expect(responseTiming(input, target, 'read-property').delayMs).toBe(4);
    expect(timingStatistics(r).minimum).toBe(2);
    target.profileId = 'vaisala-hmd65'; target.timingStatistic = 'reported';
    expect(responseTiming(input, target, 'read-property').delayMs).toBe(2);
    expect(responseTiming(input, target, 'write-property').delayMs).toBe(225);
    const trace = input.deviceProfiles.find(p => p.vendor.startsWith('Siemens'))!;
    target.profileId = trace.id; target.timingStatistic = 'mean';
    expect(timingStatistics(trace.records[0]).count).toBe(4);
    expect(responseTiming(input, target, 'read-property').fallback).toBe(true); // host timestamp deltas are not processing
  });
  it('round trips ARC156 profiles/events, migrates old files, and permits empty local drafts only', () => {
    const input = config(); input.deviceProfiles = structuredClone(DEVICE_TIMING_SEEDS);
    input.arc156!.reconfigurations.push({ id: 1, startSeconds: .5, durationSeconds: .2, reason: 'restart' });
    const envelope = { format: 'bacnet-studio-mstp', version: 2, title: 'ARC156 example', input };
    const file = parseMstpConfig(envelope);
    expect(parseMstpConfig(JSON.parse(JSON.stringify(file)))).toEqual(file);
    const empty = { ...envelope, input: { ...input, devices: [], schedulers: [] } };
    expect(parseMstpConfig(empty, { draft: true }).input.devices).toHaveLength(0);
    expect(() => parseMstpConfig(empty)).toThrow('1–128');
    const legacy = parseMstpConfig({ ...envelope, version: 1, input: { ...config(false), protocol: undefined, arc156: undefined } });
    expect(legacy.input.protocol).toBe('mstp'); expect(legacy.version).toBe(2);
  });
});
