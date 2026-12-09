import { describe, expect, it } from 'vitest';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';

function config(): MstpThroughputInput {
  return { baudRate: 38400, maxMaster: 1, maxInfoFrames: 1, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2,
    tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 60,
    devices: [
      { id: 0, name: 'Supervisor', mac: 0, role: 'poller', targetMac: 1, pollsPerSecond: 10000, maxInfoFrames: null },
      { id: 1, name: 'Controller', mac: 1, role: 'listener', targetMac: 0, pollsPerSecond: 0, maxInfoFrames: null }
    ] };
}
function simulate(input = config()) {
  const result = calculateMstpThroughput(input);
  if (!result.valid) throw new Error(result.errors.join('\n'));
  return result;
}

describe('MS/TP APDU throughput planning', () => {
  it('does not charge confirmed replies against a listening target’s Max Info Frames', () => {
    const input = config();
    input.devices[0].maxInfoFrames = 10;
    input.devices[1].maxInfoFrames = 1;
    const one = simulate(input);
    input.devices[1].maxInfoFrames = 255;
    const many = simulate(input);
    expect(many.capacity).toBe(one.capacity);
    expect(many.rotationMs).toBe(one.rotationMs);
    expect(many.queue).toEqual(one.queue);
  });

  it('matches a hand-computed confirmed exchange including serial framing and token handoff', () => {
    const result = simulate();
    const bitMs = 1000 / 38400;
    const exchange = (20 + 2 + 10) * 10 * bitMs + 2 + (60 + 2 + 10) * 10 * bitMs + 40 * bitMs;
    const rotation = exchange + 2 * (80 * bitMs + 40 * bitMs);
    expect(result.transactionMs).toBeCloseTo(exchange);
    expect(result.rotationMs).toBeCloseTo(rotation);
    expect(result.capacity).toBeCloseTo(1000 / rotation);
    expect(result.completed).toBeCloseTo(result.capacity);
    expect(result.transactions).toBeCloseTo(result.completed * 60);
    expect(result.apdusPerSecond).toBeCloseTo(result.completed * 2);
    expect(result.limited).toBe(true);
    expect(result.trafficMs + result.tokenMs + result.accessMs + result.maintenanceMs).toBeCloseTo(result.rotationMs);
  });

  it('meets low demand without treating Max Info Frames as traffic that must be sent', () => {
    const input = config();
    input.devices[0].pollsPerSecond = 1;
    const result = simulate(input);
    expect(result.completed).toBeCloseTo(1);
    expect(result.limited).toBe(false);
    const overhead = result.tokenMs + result.accessMs;
    expect(result.rotationMs).toBeCloseTo(overhead / (1 - result.transactionMs / 1000));
  });

  it('estimates average ready-to-reply latency without counting trailing turnaround', () => {
    const input = config();
    input.devices[0].pollsPerSecond = 1;
    const result = simulate(input);
    const bitMs = 1000 / 38400;
    const replyCompletion = (32 + 72) * 10 * bitMs + 2;
    const rotation = 2 * (80 + 40) * bitMs / (1 - (replyCompletion + 40 * bitMs) / 1000);
    expect(result.meanTokenWaitMs).toBeCloseTo(rotation / 2);
    expect(result.exchangeCompletionMs).toBeCloseTo(replyCompletion);
    expect(result.meanLatencyMs).toBeCloseTo(rotation / 2 + replyCompletion);
    expect(result.devices[0].meanLatencyMs).toBeCloseTo(result.meanLatencyMs!);
    expect(result.devices[1].meanLatencyMs).toBeNull();
    expect(simulate({ ...input, durationSeconds: 600 }).meanLatencyMs).toBe(result.meanLatencyMs);
  });

  it('ends unconfirmed latency at the last transmitted request bit', () => {
    const input = config();
    input.devices[0].pollsPerSecond = 1;
    const confirmed = simulate(input);
    input.confirmed = false;
    input.responseBytes = NaN;
    input.replyDelayMs = NaN;
    const result = simulate(input);
    expect(result.exchangeCompletionMs).toBeCloseTo(32 * 10 * 1000 / 38400);
    expect(result.meanLatencyMs).toBeCloseTo(result.meanTokenWaitMs + result.exchangeCompletionMs);
    expect(result.meanLatencyMs!).toBeLessThan(confirmed.meanLatencyMs!);
  });

  it('does not present finite average latency for a growing queue or silently omit overloaded pollers', () => {
    const input = config();
    input.devices[1].role = 'poller';
    input.devices[1].pollsPerSecond = 0.1;
    const result = simulate(input);
    expect(result.devices[0].limited).toBe(true);
    expect(result.devices[0].meanLatencyMs).toBeNull();
    expect(result.devices[1].meanLatencyMs).toBeCloseTo(result.meanTokenWaitMs + result.exchangeCompletionMs);
    expect(result.meanLatencyMs).toBeNull();
  });

  it('reports no average for idle traffic, including zero-rate pollers', () => {
    const input = config();
    input.devices[0].pollsPerSecond = 0;
    const result = simulate(input);
    expect(result.limited).toBe(false);
    expect(result.meanLatencyMs).toBeNull();
    expect(result.devices.every(device => device.meanLatencyMs === null)).toBe(true);
  });

  it('updates latency with baud, reply delay, and sparse-MAC maintenance', () => {
    const input = config();
    input.devices[0].pollsPerSecond = 1;
    const baseline = simulate(input).meanLatencyMs!;
    expect(simulate({ ...input, baudRate: 76800 }).meanLatencyMs!).toBeLessThan(baseline);
    expect(simulate({ ...input, replyDelayMs: 20 }).meanLatencyMs!).toBeGreaterThan(baseline);
    expect(simulate({ ...input, maxMaster: 127 }).meanLatencyMs!).toBeGreaterThan(baseline);
  });

  it('counts unconfirmed traffic as one APDU and ignores unused response settings', () => {
    const input = config();
    input.confirmed = false;
    input.responseBytes = NaN;
    input.replyDelayMs = NaN;
    input.timeoutScope = 'reply';
    input.timeoutMs = NaN; // reply-only deadlines do not apply to unconfirmed sends
    input.devices[0].targetMac = 254;
    const result = simulate(input);
    expect(result.apdusPerSecond).toBe(result.completed);
    expect(result.completed).toBeGreaterThan(simulate().completed);
  });

  it('distinguishes a listening token holder from a non-token responder', () => {
    const input = config();
    const listening = simulate(input);
    input.devices[1].role = 'responder';
    const responder = simulate(input);
    expect(responder.managerCount).toBe(1);
    expect(responder.tokenMs).toBe(0);
    expect(responder.completed).toBeGreaterThan(listening.completed);
    input.devices[1].mac = 200;
    input.devices[0].targetMac = 200;
    expect(simulate(input).valid).toBe(true);
  });

  it('uses actual MAC gaps and Max Master for periodic maintenance', () => {
    const compact = simulate();
    const input = config();
    input.maxMaster = 127;
    input.devices[1].mac = 64;
    input.devices[0].targetMac = 64;
    const sparse = simulate(input);
    expect(sparse.emptyAddresses).toBe(126);
    expect(sparse.maintenanceMs).toBeGreaterThan(0);
    expect(compact.maintenanceMs).toBe(0);
    expect(sparse.completed).toBeLessThan(compact.completed);
  });

  it('allocates continuously backlogged pollers according to individual frame budgets', () => {
    const input = config();
    input.devices[1].role = 'poller';
    input.devices[1].pollsPerSecond = 10000;
    input.devices[1].maxInfoFrames = 4;
    const result = simulate(input);
    expect(result.devices[1].completed / result.devices[0].completed).toBeCloseTo(4);
    expect(result.completed).toBeCloseTo(result.capacity);
  });

  it('preserves a small poller demand while sharing remaining capacity with a busy poller', () => {
    const input = config();
    input.devices[1].role = 'poller';
    input.devices[1].pollsPerSecond = 0.1;
    const result = simulate(input);
    expect(result.devices[1].completed).toBeCloseTo(0.1);
    expect(result.devices[1].limited).toBe(false);
    expect(result.devices[0].limited).toBe(true);
    expect(result.trafficMs + result.tokenMs + result.accessMs + result.maintenanceMs).toBeCloseTo(result.rotationMs);
  });

  it('returns zero application traffic for listeners without removing token maintenance', () => {
    const input = config();
    input.devices[0].role = 'listener';
    input.devices[0].maxInfoFrames = NaN; // unused override must not poison idle results
    const result = simulate(input);
    expect(result.completed).toBe(0);
    expect(result.capacity).toBe(0);
    expect(result.apdusPerSecond).toBe(0);
    expect(result.rotationMs).toBeGreaterThan(0);
    expect(result.wireUtilization).toBeGreaterThan(0);
    expect(result.limited).toBe(false);
  });

  it('increases capacity with baud and frame budget and reduces it with larger replies or slower devices', () => {
    const baseline = simulate().capacity;
    expect(simulate({ ...config(), baudRate: 76800 }).capacity).toBeGreaterThan(baseline);
    expect(simulate({ ...config(), maxInfoFrames: 10 }).capacity).toBeGreaterThan(baseline);
    expect(simulate({ ...config(), responseBytes: 200 }).capacity).toBeLessThan(baseline);
    expect(simulate({ ...config(), replyDelayMs: 20 }).capacity).toBeLessThan(baseline);
  });

  it.each([
    ['duplicate MAC', (input: MstpThroughputInput) => { input.devices[1].mac = 0; }],
    ['outside Max Master', (input: MstpThroughputInput) => { input.maxMaster = 0; }],
    ['fractional MAC', (input: MstpThroughputInput) => { input.devices[1].mac = 0.5; }],
    ['broadcast MAC', (input: MstpThroughputInput) => { input.devices[1].role = 'responder'; input.devices[1].mac = 255; }],
    ['no managers', (input: MstpThroughputInput) => { input.devices.forEach(device => { device.role = 'responder'; }); }],
    ['missing target', (input: MstpThroughputInput) => { input.devices[0].targetMac = 42; }],
    ['self target', (input: MstpThroughputInput) => { input.devices[0].targetMac = 0; }],
    ['oversize NPDU', (input: MstpThroughputInput) => { input.responseBytes = 500; }],
    ['empty input', (input: MstpThroughputInput) => { input.baudRate = Number.NaN; }],
    ['invalid frame limit', (input: MstpThroughputInput) => { input.devices[0].maxInfoFrames = 0; }],
    ['infinite rate', (input: MstpThroughputInput) => { input.devices[0].pollsPerSecond = Infinity; }],
    ['zero queue depth', (input: MstpThroughputInput) => { input.queueDepth = 0; }],
    ['fractional queue depth', (input: MstpThroughputInput) => { input.queueDepth = 1.5; }],
    ['excessive queue depth', (input: MstpThroughputInput) => { input.queueDepth = 1001; }],
    ['invalid timeout', (input: MstpThroughputInput) => { input.timeoutMs = NaN; }],
    ['zero timeout', (input: MstpThroughputInput) => { input.timeoutMs = 0; }],
    ['excessive timeout', (input: MstpThroughputInput) => { input.timeoutMs = 60001; }],
  ])('rejects %s instead of reporting throughput', (_, mutate) => {
    const input = config();
    mutate(input);
    const result = calculateMstpThroughput(input);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect('completed' in result).toBe(false);
  });
});
