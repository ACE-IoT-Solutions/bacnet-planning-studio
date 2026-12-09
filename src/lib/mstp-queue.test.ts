import { describe, expect, it } from 'vitest';
import { simulateMstpQueue, type MstpQueueTiming } from './mstp-queue';
import type { MstpThroughputInput } from './mstp-throughput';

function input(): MstpThroughputInput {
  return { baudRate: 38400, maxMaster: 0, maxInfoFrames: 1, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2,
    tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 1,
    queueDepth: 1, timeoutMs: 1000, timeoutScope: 'transaction',
    devices: [{ id: 0, name: 'Poller', mac: 0, role: 'poller', targetMac: 200, pollsPerSecond: 1, maxInfoFrames: null },
      { id: 1, name: 'Responder', mac: 200, role: 'responder', targetMac: 0, pollsPerSecond: 0, maxInfoFrames: null }] };
}
const timing: MstpQueueTiming = { requestMs: 2, exchangeCompletionMs: 5, turnaroundMs: 1, tokenFrameMs: 1, maintenanceMs: [0] };
function assertAccounting(result: ReturnType<typeof simulateMstpQueue>, depthLimit: number) {
  expect(result.offered).toBe(result.completed + result.rejected + result.timedOut + result.pending);
  for (const target of result.targets) {
    expect(target.offered).toBe(target.completed + target.rejected + target.timedOut + target.pending);
  }
  for (const device of result.devices) {
    const destinations = result.targets.filter(target => target.sourceId === device.id);
    expect(destinations.reduce((sum, target) => sum + target.offered, 0)).toBe(device.offered);
    expect(destinations.reduce((sum, target) => sum + target.completed, 0)).toBe(device.completed);
    expect(device.offered).toBe(device.completed + device.rejected + device.timedOut + device.pending);
    expect(device.peakDepth).toBeLessThanOrEqual(depthLimit);
    expect(device.waiting).toBeLessThanOrEqual(device.peakDepth);
    expect(device.meanDepth).toBeLessThanOrEqual(device.peakDepth);
    expect(device.meanDepth).toBeGreaterThanOrEqual(0);
    expect(device.pending).toBeLessThanOrEqual(depthLimit + 1);
  }
}

describe('MS/TP finite FIFO queues', () => {
  it('allows four requests and four immediate replies during a four-frame token visit, regardless of the target’s one-frame budget', () => {
    const config = input();
    config.maxMaster = 1;
    config.queueDepth = 1000;
    config.devices = [
      { ...config.devices[0], pollsPerSecond: 1000, targetMac: 1, maxInfoFrames: 4 },
      { ...config.devices[0], id: 1, mac: 1, pollsPerSecond: 1000, targetMac: 0, maxInfoFrames: 1 }
    ];
    const result = simulateMstpQueue(config, { ...timing, maintenanceMs: [0, 0] });
    // Each rotation: A sends four 6 ms exchanges, B sends one, plus 4 ms
    // handoff overhead. A completes at 6/12/18/24 + 34k ms; B at 32 + 34k.
    // B replies to all 118 A requests while initiating just 29 of its own.
    expect(result.devices[0].completed).toBe(118);
    expect(result.devices[1].completed).toBe(29);
    expect(result.timedOut).toBe(0);
    expect(result.rejected).toBe(0);
    assertAccounting(result, 1000);
  });

  it.each(['listener', 'responder'] as const)('does not apply a %s target’s Info Frames budget to immediate replies', role => {
    const config = input();
    config.devices[0].pollsPerSecond = 1000;
    config.devices[0].maxInfoFrames = 4;
    config.devices[1].role = role;
    config.devices[1].maxInfoFrames = 1;
    if (role === 'listener') {
      config.maxMaster = 1;
      config.devices[1].mac = 1;
      config.devices[0].targetMac = 1;
    }
    const modelTiming = role === 'listener' ? { ...timing, maintenanceMs: [0, 0] } : timing;
    const one = simulateMstpQueue(config, modelTiming);
    config.devices[1].maxInfoFrames = 255;
    expect(simulateMstpQueue(config, modelTiming)).toEqual(one);
    expect(one.completed).toBeGreaterThan(1);
  });

  it('measures a known ready-to-reply latency and accepts exact-deadline completions', () => {
    const result = simulateMstpQueue({ ...input(), timeoutMs: 5 }, timing);
    // Arrival at 500 ms; the sole manager is ready at that instant. Five ms on wire.
    expect(result.offered).toBe(1);
    expect(result.completed).toBe(1);
    expect(result.meanLatencyMs).toBe(5);
    expect(result.meanWaitMs).toBe(0);
    expect(result.timedOut).toBe(0);
    expect(result.devices[1].meanLatencyMs).toBeNull();
    assertAccounting(result, 1);
  });

  it('expires an in-flight request once and excludes its late reply from successful latency', () => {
    const result = simulateMstpQueue({ ...input(), timeoutMs: 4 }, timing);
    expect(result.timedOut).toBe(1);
    expect(result.completed).toBe(0);
    expect(result.pending).toBe(0);
    expect(result.meanLatencyMs).toBeNull();
    assertAccounting(result, 1);
  });

  it('keeps waiting queues bounded and reports overflow separately from timeouts', () => {
    const config = input();
    config.devices[0].pollsPerSecond = 1000;
    const shallow = simulateMstpQueue(config, timing);
    expect(shallow.rejected).toBeGreaterThan(0);
    expect(shallow.timedOut).toBe(0);
    expect(shallow.peakDepth).toBe(1);
    expect(shallow.meanLatencyMs).not.toBeNull();
    assertAccounting(shallow, 1);
    const deep = simulateMstpQueue({ ...config, queueDepth: 100 }, timing);
    expect(deep.rejected).toBeLessThan(shallow.rejected);
    expect(deep.meanLatencyMs!).toBeGreaterThan(shallow.meanLatencyMs!);
    assertAccounting(deep, 100);
  });

  it('expires queued work before admission of new work and before its token visit', () => {
    const config = input();
    config.devices[0].pollsPerSecond = 1000;
    const short = simulateMstpQueue({ ...config, timeoutMs: 2 }, timing);
    const long = simulateMstpQueue({ ...config, timeoutMs: 1000 }, timing);
    expect(short.timedOut).toBeGreaterThan(0);
    expect(short.rejected).toBeLessThan(long.rejected);
    expect(short.completed).toBe(0);
    assertAccounting(short, 1);
  });

  it('starts reply-only timeout at the last request bit and leaves queued requests alive', () => {
    const config = input();
    config.devices[0].pollsPerSecond = 1000;
    config.queueDepth = 100;
    config.timeoutMs = 3; // reply completes 3 ms after the 2 ms request
    const reply = simulateMstpQueue({ ...config, timeoutScope: 'reply' }, timing);
    const whole = simulateMstpQueue({ ...config, timeoutScope: 'transaction' }, timing);
    expect(reply.completed).toBeGreaterThan(0);
    expect(reply.timedOut).toBe(0);
    expect(reply.meanLatencyMs!).toBeGreaterThan(config.timeoutMs);
    expect(whole.completed).toBe(0);
    expect(whole.timedOut).toBeGreaterThan(0);
    const tooShort = simulateMstpQueue({ ...config, timeoutScope: 'reply', timeoutMs: 2 }, timing);
    expect(tooShort.completed).toBe(0);
    expect(tooShort.timedOut).toBeGreaterThan(0);
    assertAccounting(reply, 100);
    assertAccounting(whole, 100);
    assertAccounting(tooShort, 100);
  });

  it('ignores reply-only timeout for unconfirmed sends while honoring whole-transaction deadlines', () => {
    const config = { ...input(), confirmed: false, timeoutMs: 1 };
    const sendTiming = { ...timing, exchangeCompletionMs: 2 };
    expect(simulateMstpQueue({ ...config, timeoutScope: 'reply' }, sendTiming).completed).toBe(1);
    const whole = simulateMstpQueue({ ...config, timeoutScope: 'transaction' }, sendTiming);
    expect(whole.completed).toBe(0);
    expect(whole.timedOut).toBe(1);
  });

  it('retains pending work at the sample boundary without counting it as failure', () => {
    const config = input();
    config.devices[0].pollsPerSecond = 1 / 1.998; // first arrival at 999 ms
    const result = simulateMstpQueue(config, timing);
    expect(result.offered).toBe(1);
    expect(result.completed).toBe(0);
    expect(result.pending).toBe(1);
    expect(result.timedOut).toBe(0);
    assertAccounting(result, 1);
  });

  it('tracks per-poller limits and weights aggregate latency by successful completions', () => {
    const config = input();
    config.maxMaster = 1;
    config.devices = [
      { ...config.devices[0], pollsPerSecond: 500, targetMac: 1 },
      { ...config.devices[0], id: 1, mac: 1, pollsPerSecond: 5, targetMac: 0, maxInfoFrames: 4 }
    ];
    const result = simulateMstpQueue(config, { ...timing, maintenanceMs: [0, 0] });
    expect(result.devices[0].rejected).toBeGreaterThan(0);
    expect(result.devices[1].rejected).toBe(0);
    const weighted = result.devices.reduce((sum, device) => sum + device.completed * (device.meanLatencyMs ?? 0), 0) / result.completed;
    expect(result.meanLatencyMs).toBeCloseTo(weighted);
    assertAccounting(result, 1);
  });

  it('bounds live simulations, reports the actual sample, and gives repeatable results', () => {
    const config = { ...input(), durationSeconds: 86400 };
    const normal = simulateMstpQueue(config, timing);
    expect(normal.sampleSeconds).toBe(60);
    expect(normal.projected).toBe(true);
    expect(normal.eventLimitReached).toBe(false);
    config.devices[0].pollsPerSecond = 10000;
    const busy = simulateMstpQueue(config, timing);
    expect(busy.eventLimitReached).toBe(true);
    expect(busy.sampleSeconds).toBeLessThan(60);
    expect(busy.sampleSeconds).toBeGreaterThan(0);
    expect(simulateMstpQueue(config, timing)).toEqual(busy);
    assertAccounting(busy, 1);
  });

  it('returns no queue samples or failures for listening devices', () => {
    const config = input();
    config.devices[0].role = 'listener';
    const result = simulateMstpQueue(config, timing);
    expect(result.offered).toBe(0);
    expect(result.completed).toBe(0);
    expect(result.peakDepth).toBe(0);
    expect(result.meanLatencyMs).toBeNull();
    assertAccounting(result, 1);
  });
});
