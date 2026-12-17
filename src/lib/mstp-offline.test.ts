import { describe, expect, it } from 'vitest';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import { createMstpScheduler } from './mstp-schedulers';
import { createArc156Settings } from './serial-timing';
import { parseMstpConfig } from './mstp-config';
import { summarizeRefreshes } from './mstp-freshness';
import { mstpFlowGraph } from './mstp-flow';
function input(): MstpThroughputInput {
  return { baudRate: 38400, maxMaster: 3, maxInfoFrames: 10, confirmed: true, requestBytes: 20, responseBytes: 60,
    npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 10, queueDepth: 100,
    timeoutMs: 500, timeoutScope: 'reply', retryCount: 2, maxOutstanding: 1,
    devices: Array.from({ length: 4 }, (_, id) => ({ id, name: id ? `Controller ${id}` : 'Supervisor', mac: id,
      role: id ? 'listener' : 'poller', targetMac: id ? 0 : 1, pollsPerSecond: 1, maxInfoFrames: null })),
    schedulers: [createMstpScheduler(1, 0)] };
}
function run(i: MstpThroughputInput) { const r = calculateMstpThroughput(i); if (!r.valid) throw Error(r.errors.join(' ')); return r; }
function conserve(r: ReturnType<typeof run>) {
  const q = r.queue;
  expect(q.offered).toBe(q.completed + q.rejected + q.timedOut + q.pending);
  for (const t of q.targets) expect(t.offered).toBe(t.completed + t.rejected + t.timedOut + t.pending);
}
describe('offline trunk comparison', () => {
  it('keeps multiple failed targets scheduled, retries them, and ages healthy reads', () => {
    const i = input(), baseline = run(i);
    i.devices[1].offline = true; i.devices[2].offline = true;
    const failed = run(i); conserve(failed);
    expect(failed.managerCount).toBe(2);
    for (const mac of [1, 2]) {
      const t = failed.queue.targets.find(t => t.targetMac === mac)!;
      expect(t.offered).toBeGreaterThan(0); expect(t.completed).toBe(0); expect(t.timedOut).toBeGreaterThan(0);
    }
    expect(failed.queue.retryAttempts).toBeGreaterThan(0);
    expect(failed.queue.scheduled.offered).toBe(30 + failed.queue.retryAttempts);
    const healthy = failed.queue.freshness.find(f => f.targetMac === 3)!;
    const normal = baseline.queue.freshness.find(f => f.targetMac === 3)!;
    expect(healthy.updates).toBeGreaterThan(0);
    expect(healthy.p95AgeMs!).toBeGreaterThan(normal.p95AgeMs!);
    expect(failed.queue.freshness.some(f => f.targetMac === 1 || f.targetMac === 2)).toBe(false);
    const graph = mstpFlowGraph(failed.queue, i, 'all', true);
    expect(graph.total).toBe(failed.queue.offered);
    expect(graph.nodes.every(n => n.count > 0)).toBe(true);
  });
  it('does not count a long application timeout as continuously busy wire time', () => {
    const i = input(); i.timeoutMs = 2000; i.devices[1].offline = true;
    const serialized = run(i); i.maxOutstanding = 0; const concurrent = run(i);
    expect(serialized.queue.wireBusyMs).toBeLessThan(serialized.queue.sampleSeconds * 1000);
    expect(concurrent.queue.freshness.find(f => f.targetMac === 3)!.updates).toBeGreaterThan(serialized.queue.freshness.find(f => f.targetMac === 3)!.updates);
  });
  it('limits retries per original read, never retries queued expiry, and respects queue depth', () => {
    const i = input(); i.durationSeconds = 5; i.devices[1].offline = true;
    Object.assign(i.schedulers![0], { targetMode: 'single', targetMac: 1, runs: 1 });
    const r = run(i); conserve(r);
    expect(r.queue.scheduled.offered).toBe(3); expect(r.queue.retryAttempts).toBe(2);
    expect(r.queue.timedOut).toBe(3); expect(r.queue.completed).toBe(0);
    i.timeoutScope = 'transaction'; i.timeoutMs = 1; i.queueDepth = 1;
    const queued = run(i); conserve(queued); expect(queued.queue.retryAttempts).toBe(0);
    expect(queued.queue.targets[0].expiredWaiting).toBe(1);
    expect(queued.queue.peakDepth).toBeLessThanOrEqual(1);
  });
  it('excludes offline token holders and explicit discovery responders', () => {
    const i = input(); i.devices[1].offline = true; i.devices[2].offline = true;
    i.schedulers = [{ ...createMstpScheduler(2, 0, 'who-is'), runs: 1, whoIsReplyMacs: [1, 2, 3] }];
    const r = run(i); conserve(r);
    expect(r.queue.discovery.expected).toBe(1); expect(r.queue.discovery.sent).toBe(1);
    expect(r.queue.targets.filter(t => t.service === 'i-am').map(t => t.sourceId)).toEqual([3]);
    i.devices.forEach(d => d.offline = true);
    const none = run(i); expect(none.queue.offered).toBe(0); expect(none.queue.dataFrames).toBe(0);
    expect(none.capacity).toBe(0); expect(none.wireUtilization).toBe(0);
  });
  it('models ARC156 offline recipients as failed buffer enquiries without sending an application frame', () => {
    const i = input(); i.protocol = 'arc156'; i.arc156 = createArc156Settings(); i.baudRate = 156250;
    i.devices.forEach(d => { d.mac += 1; }); i.devices[1].offline = true;
    i.schedulers = [{ ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 2, runs: 1 }];
    const r = run(i); conserve(r);
    expect(r.queue.dataFrames).toBe(0); expect(r.queue.completed).toBe(0); expect(r.queue.retryAttempts).toBe(2);
    expect(r.queue.devices.find(d => d.id === 0)!.linkTimeouts).toBe(3);
  });
  it('persists arbitrary offline selections and retry policy, while older configurations stay online', () => {
    const i = input(); i.devices[1].offline = true; i.devices[3].offline = true;
    const config = parseMstpConfig({ format: 'bacnet-studio-mstp', version: 2, title: 'Two offline', input: i });
    const restored = parseMstpConfig(JSON.parse(JSON.stringify(config)));
    expect(restored.input.devices.filter(d => d.offline).map(d => d.id)).toEqual([1, 3]);
    expect(restored.input.retryCount).toBe(2); expect(restored.input.maxOutstanding).toBe(1);
    delete i.retryCount; delete i.maxOutstanding; i.devices.forEach(d => delete d.offline);
    const old = parseMstpConfig({ ...config, input: i });
    expect(old.input.devices.every(d => !d.offline)).toBe(true);
    expect(old.input.retryCount).toBe(0); expect(old.input.maxOutstanding).toBe(0);
    expect(() => parseMstpConfig({ ...config, input: { ...i, retryCount: -1 } })).toThrow();
  });
});
describe('requester offline backoff', () => {
  it('defaults to none and preserves existing behavior', () => {
    const i = input(); i.devices[1].offline = true;
    const legacy = run(i);
    i.devices.forEach(d => d.backoffMode = 'none');
    expect(run(i)).toEqual(legacy);
    expect(legacy.queue.backoff).toMatchObject({ suppressed: 0, activations: 0 });
  });
  it('pauses failed destinations, keeps healthy polls, and conserves admitted work', () => {
    const i = input(); i.devices[1].offline = true;
    const none = run(i);
    Object.assign(i.devices[0], { backoffMode: 'fixed', backoffSeconds: 30 });
    const r = run(i); conserve(r);
    expect(r.queue.backoff.activations).toBe(1);
    expect(r.queue.backoff.suppressed).toBeGreaterThan(0);
    expect(r.queue.backoff.destinations.every(d => d.sourceId === 0 && d.targetMac === 1)).toBe(true);
    expect(r.queue.offered + r.queue.backoff.suppressed).toBe(30 + r.queue.retryAttempts);
    expect(r.queue.retryAttempts).toBeLessThan(none.queue.retryAttempts);
    expect(r.queue.freshness.find(f => f.targetMac === 3)!.updates).toBeGreaterThan(0);
    expect(mstpFlowGraph(r.queue, i, 'all', true).total).toBe(r.queue.offered);
  });
  it('keeps requesters independent and does not apply a router policy to external clients', () => {
    const i = input(); i.retryCount = 0; i.maxOutstanding = 0; i.devices[1].offline = true;
    i.devices[2].role = 'poller';
    Object.assign(i.devices[0], { kind: 'router', backoffMode: 'fixed', backoffSeconds: 30 });
    i.schedulers = [
      { ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 1 },
      { ...createMstpScheduler(2, 2), targetMode: 'single', targetMac: 1 },
      { ...createMstpScheduler(3, 0), targetMode: 'single', targetMac: 1, sourceEndpoint: 'external' }
    ];
    const r = run(i); conserve(r);
    expect(r.queue.schedulers.find(s => s.id === '1')!.offered).toBeLessThan(10);
    expect(r.queue.schedulers.find(s => s.id === '2')!.offered).toBe(10);
    expect(r.queue.schedulers.find(s => s.id === '3')!.offered).toBe(10);
    expect(r.queue.backoff.destinations.every(d => d.schedulerId === '1')).toBe(true);
  });
  it('honors failure thresholds across schedules and resumes after a finite cooldown', () => {
    const i = input(); i.devices[1].offline = true; i.retryCount = 0;
    Object.assign(i.devices[0], { backoffMode: 'fixed', backoffSeconds: 1, backoffFailureThreshold: 2 });
    i.schedulers = [{ ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 1, intervalSeconds: .5, runs: 1 },
      { ...createMstpScheduler(2, 0), targetMode: 'single', targetMac: 1, startSeconds: 1, runs: 1 }];
    expect(run(i).queue.backoff.activations).toBe(1);
    i.schedulers = [{ ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 1, intervalSeconds: .5 }];
    const r = run(i); conserve(r);
    expect(r.queue.backoff.activations).toBeGreaterThan(1);
    expect(r.queue.backoff.suppressed).toBeGreaterThan(0);
    i.devices[0].backoffSeconds = 30;
    expect(run(i).queue.backoff.activations).toBe(1);
  });
  it('does not treat queued expiry or discovery as a failed retry cycle', () => {
    const i = input(); i.devices[1].offline = true;
    Object.assign(i.devices[0], { backoffMode: 'fixed', backoffSeconds: 30 });
    Object.assign(i.schedulers![0], { targetMode: 'single', targetMac: 1, runs: 1 });
    i.timeoutScope = 'transaction'; i.timeoutMs = 1;
    const q = run(i).queue;
    expect(q.targets[0].expiredWaiting).toBe(1);
    expect(q.backoff.activations).toBe(0);
    i.timeoutMs = 500; i.schedulers = [createMstpScheduler(1, 0, 'who-is')];
    expect(run(i).queue.backoff.activations).toBe(0);
  });
  it('round-trips requester settings, defaults legacy files, and rejects invalid policies', () => {
    const i = input(); Object.assign(i.devices[0], { backoffMode: 'fixed', backoffSeconds: 45, backoffFailureThreshold: 3 });
    const raw = { format: 'bacnet-studio-mstp', version: 2, title: 'Backoff', input: i };
    expect(parseMstpConfig(JSON.parse(JSON.stringify(raw))).input.devices[0]).toMatchObject({ backoffMode: 'fixed', backoffSeconds: 45, backoffFailureThreshold: 3 });
    expect(parseMstpConfig(raw).input.devices[1].backoffMode).toBe('none');
    i.devices[0].backoffSeconds = 0;
    expect(() => parseMstpConfig(raw)).toThrow();
    i.devices[0].backoffSeconds = 45; i.devices[0].backoffFailureThreshold = 0;
    expect(() => parseMstpConfig(raw)).toThrow();
  });
});
describe('time-weighted refresh age', () => {
  it('includes a stalled final interval and reports the unknown initial interval separately', () => {
    const f = summarizeRefreshes([1000, 2000, 3000], 7000);
    expect(f.updates).toBe(3); expect(f.unknownMs).toBe(1000);
    expect(f.meanAgeMs).toBe(1500); expect(f.p95AgeMs).toBeCloseTo(3700);
    expect(f.maxAgeMs).toBe(4000); expect(f.endAgeMs).toBe(4000);
    expect(summarizeRefreshes([], 7000)).toMatchObject({ unknownMs: 7000, meanAgeMs: null, p95AgeMs: null, maxAgeMs: null });
  });
});
