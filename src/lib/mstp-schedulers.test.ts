import { describe, expect, it } from 'vitest';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import { createMstpScheduler, mstpServiceTiming, mstpStreams, type MstpService } from './mstp-schedulers';
import { mstpHealth } from './mstp-health';

function input(service: MstpService = 'read-property'): MstpThroughputInput {
  const scheduler = createMstpScheduler(1, 0, service);
  scheduler.runs = 1;
  return { baudRate: 38400, maxMaster: 2, maxInfoFrames: 1, confirmed: true, requestBytes: 20,
    responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20,
    durationSeconds: 2, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction',
    devices: [
      { id: 0, mac: 0, name: 'Router', kind: 'router', role: 'poller', targetMac: 1, pollsPerSecond: 0, maxInfoFrames: 1 },
      { id: 1, mac: 1, name: 'Controller A', kind: 'device', role: 'listener', targetMac: 0, pollsPerSecond: 0, maxInfoFrames: 1 },
      { id: 2, mac: 2, name: 'Controller B', kind: 'device', role: 'listener', targetMac: 0, pollsPerSecond: 0, maxInfoFrames: 1 },
      { id: 3, mac: 200, name: 'Subordinate', kind: 'device', role: 'responder', targetMac: 0, pollsPerSecond: 0, maxInfoFrames: null }
    ], schedulers: [scheduler] };
}
function run(config = input()) {
  const result = calculateMstpThroughput(config);
  if (!result.valid) throw new Error(result.errors.join('\n'));
  const q = result.queue;
  expect(q.offered).toBe(q.completed + q.rejected + q.timedOut + q.pending);
  for (const target of q.targets) expect(target.offered).toBe(target.completed + target.rejected + target.timedOut + target.pending);
  expect(q.scheduled.offered + q.discovery.offered).toBe(q.offered);
  expect(q.wireBusyMs).toBeLessThanOrEqual(q.sampleSeconds * 1000 + 1e-6);
  return result;
}

describe('captured service and reply behavior', () => {
  it('charges postponed responses to the responding station, while immediate replies bypass its token queue', () => {
    const config = input('write-property');
    config.schedulers![0].targetMode = 'single';
    const immediate = run(config);
    expect(immediate.queue.devices[1].responses.sent).toBe(0);
    config.schedulers![0].replyMode = 'postponed';
    const postponed = run(config);
    expect(postponed.queue.scheduled.completed).toBe(1);
    expect(postponed.queue.devices[1].responses).toMatchObject({ offered: 1, sent: 1 });
    expect(postponed.queue.dataFrames).toBe(2); // Reply Postponed is link control, not an APDU
    expect(postponed.queue.scheduled.meanLatencyMs!).toBeGreaterThan(immediate.queue.scheduled.meanLatencyMs!);
  });
  it('lets target Info Frames limit postponed response throughput', () => {
    const config = input();
    Object.assign(config.schedulers![0], { targetMode: 'single', runs: null, intervalSeconds: .01, replyMode: 'postponed' });
    config.devices[0].maxInfoFrames = 50;
    const constrained = run(config);
    config.devices[1].maxInfoFrames = 50;
    const expanded = run(config);
    expect(expanded.queue.devices[1].responses.sent).toBeGreaterThan(constrained.queue.devices[1].responses.sent);
    expect(expanded.queue.scheduled.completed).toBeGreaterThan(constrained.queue.scheduled.completed);
  });
  it('keeps expired initiators expired while their delayed routed replies still consume bus time', () => {
    const config = input(); config.devices[1].kind = 'router';
    Object.assign(config.schedulers![0], { targetMode: 'external', replyMode: 'postponed', externalReplyDelayMs: 500 });
    config.timeoutMs = 20;
    const result = run(config);
    expect(result.queue.scheduled.completed).toBe(0); expect(result.queue.scheduled.timedOut).toBe(1);
    expect(result.queue.devices[1].responses.sent).toBe(1); expect(result.queue.devices[1].router.egressForwarded).toBe(1);
    expect(result.queue.dataFrames).toBe(2);
  });
  it('uses explicit discovery responders, including multiple identities through one router', () => {
    const config = input('who-is');
    config.schedulers![0].whoIsReplyMacs = [];
    expect(run(config).queue.discovery.expected).toBe(0);
    config.schedulers![0].whoIsReplyMacs = [1,1];
    const result = run(config);
    expect(result.queue.discovery.expected).toBe(2); expect(result.queue.devices[1].iamSent).toBe(2); expect(result.queue.devices[2].iamSent).toBe(0);
    config.schedulers![0].whoIsReplyMacs = [200];
    expect(calculateMstpThroughput(config).valid).toBe(false);
  });
});

describe('Independent MS/TP request schedulers', () => {
  it('fans one transmitted Who-Is out to queued I-Am on every other token holder, excluding non-token responders', () => {
    const result = run(input('who-is'));
    expect(result.queue.scheduled.offered).toBe(1);
    expect(result.queue.scheduled.completed).toBe(1);
    expect(result.queue.discovery.expected).toBe(2);
    expect(result.queue.discovery.completed).toBe(2);
    expect(result.queue.devices.map(d => d.iamSent)).toEqual([0, 1, 1, 0]);
    expect(result.queue.devices[1].peakDepth).toBe(1);
    expect(result.queue.dataFrames).toBe(3);
  });
  it('distinguishes one Who-Is broadcast from one directed read per selected target', () => {
    const result = run();
    expect(result.queue.scheduled.offered).toBe(3);
    expect(result.queue.scheduled.completed).toBe(3);
    expect(result.queue.discovery.offered).toBe(0);
    expect(result.queue.dataFrames).toBe(6);
    expect(result.queue.devices.slice(1).every(d => d.peakDepth === 0)).toBe(true);
  });
  it('uses different RP/RPM frame sizes and reports wire APDUs independently of successful transactions', () => {
    const config = input();
    config.schedulers![0].targetMode = 'single';
    const rp = run(config);
    const stream = mstpStreams(config)[0];
    expect(mstpServiceTiming(config, stream).requestMs).toBeCloseTo(28 * 10000 / 38400);
    config.schedulers![0] = { ...createMstpScheduler(1, 0, 'read-property-multiple'), runs: 1, targetMode: 'single' };
    const rpm = run(config);
    expect(rpm.queue.scheduled.meanLatencyMs!).toBeGreaterThan(rp.queue.scheduled.meanLatencyMs!);
    expect(rpm.queue.wireBusyMs).toBeGreaterThan(rp.queue.wireBusyMs);
    config.timeoutMs = 3;
    const expired = run(config);
    expect(expired.queue.scheduled.completed).toBe(0);
    expect(expired.queue.dataFrames).toBe(2); // late request and response still crossed the wire
  });
  it('combines multiple workloads in one source queue, with offsets, finite runs, and disabled schedules', () => {
    const config = input();
    config.schedulers![0] = { ...config.schedulers![0], targetMode: 'single', startSeconds: 1, intervalSeconds: .25, runs: 2 };
    config.schedulers!.push({ ...createMstpScheduler(2, 0, 'read-property-multiple'), targetMode: 'single', runs: 1, targetMac: 2 });
    config.schedulers!.push({ ...createMstpScheduler(3, -1, 'who-is'), enabled: false });
    const result = run(config);
    expect(result.queue.schedulers.map(s => s.offered)).toEqual([2, 1]);
    expect(result.queue.scheduled.completed).toBe(3);
    expect(result.queue.devices.slice(1).every(d => d.offered === 0)).toBe(true);
    config.schedulers![0].startSeconds = 3;
    expect(run(config).queue.schedulers[0].offered).toBe(0);
  });
  it('charges discovery responses to recipient queues and honors their frame budget during repeated broadcasts', () => {
    const config = input('who-is');
    config.schedulers![0].runs = null;
    config.schedulers![0].intervalSeconds = .01;
    config.devices[0].maxInfoFrames = 100;
    config.queueDepth = 1;
    const result = run(config);
    expect(result.queue.discovery.expected).toBeGreaterThan(0);
    expect(result.queue.discovery.rejected + result.queue.discovery.pending).toBeGreaterThan(0);
    expect(result.queue.devices[1].peakDepth).toBeLessThanOrEqual(1);
    expect(result.queue.devices[2].peakDepth).toBeLessThanOrEqual(1);
  });
  it('does not generate I-Am for a Who-Is that never leaves its queue', () => {
    const config = input('who-is');
    config.timeoutMs = 1;
    const result = run(config); // token-use delay is > 1ms, so the queued request expires first
    expect(result.queue.scheduled.timedOut).toBe(1);
    expect(result.queue.discovery.expected).toBe(0);
    expect(result.queue.discovery.offered).toBe(0);
  });
  it('allows an I-Am wire response even if the broadcast sender times out in flight', () => {
    const config = input('who-is');
    config.timeoutMs = 3;
    const result = run(config);
    expect(result.queue.scheduled.timedOut).toBe(1);
    expect(result.queue.discovery.expected).toBe(2);
    expect(result.queue.discovery.offered).toBe(2);
  });
  it('models external ingress on the router queue rather than creating artificial token holders', () => {
    const config = input();
    config.schedulers![0].sourceEndpoint = 'external';
    config.schedulers![0].runs = null;
    config.schedulers![0].intervalSeconds = .01;
    config.queueDepth = 1;
    const result = run(config);
    const router = result.queue.devices[0];
    expect(router.router.ingressOffered).toBe(result.queue.scheduled.offered);
    expect(router.router.ingressCompleted).toBe(result.queue.scheduled.completed);
    expect(router.rejected).toBeGreaterThan(0);
    expect(router.peakDepth).toBe(1);
    expect(result.managerCount).toBe(3);
    expect(result.queue.devices.slice(1).every(d => d.waiting === 0)).toBe(true);
    expect(mstpHealth(result.queue, config).tone).toBe('bad');
    expect(mstpHealth(result.queue, config).queueTone).toBe('bad');
  });
  it('models external destinations as forwarding on the router and immediate replies outside its frame budget', () => {
    const config = input();
    config.devices[1].role = 'poller';
    Object.assign(config.schedulers![0], { sourceId: 1, sourceEndpoint: 'local', targetMode: 'external', targetMac: 0, externalReplyDelayMs: 0 });
    const fast = run(config);
    config.schedulers![0].externalReplyDelayMs = 10;
    const slow = run(config);
    expect(slow.queue.scheduled.meanLatencyMs! - fast.queue.scheduled.meanLatencyMs!).toBeCloseTo(10);
    const router = slow.queue.devices[0];
    expect(router.router.egressForwarded).toBe(1);
    expect(router.router.peakForwarding).toBe(1);
    expect(router.router.forwardingInFlight).toBe(0);
    expect(router.router.meanForwarding).toBeGreaterThan(0);
    expect(router.peakDepth).toBe(0);
    expect(router.offered).toBe(0); // immediate response is not queued token traffic
  });
  it('rejects invalid endpoints and profiles instead of producing plausible-looking statistics', () => {
    const config = input();
    Object.assign(config.schedulers![0], { sourceEndpoint: 'external', sourceId: 1 });
    expect(calculateMstpThroughput(config).errors.join(' ')).toContain('ingress router');
    Object.assign(config.schedulers![0], { sourceId: 0, targetMode: 'external', targetMac: 0 });
    expect(calculateMstpThroughput(config).errors.join(' ')).toContain('two external');
    Object.assign(config.schedulers![0], { sourceEndpoint: 'local', sourceId: 1, targetMac: 0, externalReplyDelayMs: 249 });
    config.devices[1].role = 'poller';
    expect(calculateMstpThroughput(config).errors.join(' ')).toContain('≤250');
    Object.assign(config.schedulers![0], { externalReplyDelayMs: 10, requestBytes: 500 });
    expect(calculateMstpThroughput(config).errors.join(' ')).toContain('501 bytes');
  });
  it('keeps external forwarding in flight at the sample boundary even after the application deadline', () => {
    const config = input();
    config.durationSeconds = 1;
    config.timeoutMs = 20;
    config.devices[1].role = 'poller';
    Object.assign(config.schedulers![0], { sourceId: 1, targetMode: 'external', targetMac: 0,
      startSeconds: .95, externalReplyDelayMs: 100 });
    const result = run(config);
    const router = result.queue.devices[0];
    expect(result.queue.scheduled.timedOut).toBe(1);
    expect(router.router.egressForwarded).toBe(1);
    expect(router.router.forwardingInFlight).toBe(1);
    expect(router.router.meanForwarding).toBeGreaterThan(0);
    expect(router.waiting).toBe(0);
    expect(result.queue.dataFrames).toBe(1); // the external reply has not reached the wire yet
  });
  it('marks loss-free data as healthy, idle as neutral, and raw traffic measures as informational', () => {
    const config = input();
    const healthy = run(config);
    expect(mstpHealth(healthy.queue, config).tone).toBe('good');
    config.schedulers = [];
    expect(mstpHealth(run(config).queue, config).tone).toBe('neutral');
  });
});
