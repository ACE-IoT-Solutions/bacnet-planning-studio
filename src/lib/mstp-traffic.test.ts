import { describe, expect, it } from 'vitest';
import { mstpOfferedRate, mstpPollTargets } from './mstp-traffic';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';

function supervisorInput(): MstpThroughputInput {
  return {
    baudRate: 38400, maxMaster: 20, maxInfoFrames: 10, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2,
    tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 10, queueDepth: 100, timeoutMs: 3000,
    devices: Array.from({ length: 21 }, (_, mac) => ({ id: mac, name: mac === 0 ? 'Supervisor' : `Controller ${mac}`,
      mac, role: mac === 0 ? 'poller' : 'listener', targetMode: mac === 0 ? 'all' : 'single',
      targetMac: mac === 0 ? 1 : 0, pollsPerSecond: 1, maxInfoFrames: null }))
  };
}
function simulate(input = supervisorInput()) {
  const result = calculateMstpThroughput(input);
  if (!result.valid) throw new Error(result.errors.join('\n'));
  return result;
}

describe('Supervisor polling coverage', () => {
  it('offers one request per second to each of 20 controllers through one supervisor queue', () => {
    const result = simulate();
    expect(result.offered).toBe(20);
    expect(result.devices[0].offered).toBe(20);
    expect(result.devices[0].targetCount).toBe(20);
    expect(result.queue.offered).toBe(200);
    expect(result.queue.targets).toHaveLength(20);
    expect(result.queue.targets.map(target => target.targetMac)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    for (const target of result.queue.targets) {
      expect(target.sourceId).toBe(0);
      expect(target.offered).toBe(10);
      expect(target.completed).toBeGreaterThanOrEqual(9);
    }
    expect(result.queue.rejected).toBe(0);
    expect(result.queue.timedOut).toBe(0);
    expect(result.queue.devices.slice(1).every(device => device.offered === 0 && device.peakDepth === 0)).toBe(true);
    const input = supervisorInput();
    input.devices[0].targetMode = 'single';
    input.devices[0].pollsPerSecond = 20;
    const single = simulate(input);
    // Splitting a workload across destinations must not create more source queues,
    // frame budgets, or token holders. Only the destination accounting changes.
    expect(result.capacity).toBe(single.capacity);
    expect(result.rotationMs).toBe(single.rotationMs);
    expect(result.managerCount).toBe(single.managerCount);
    expect(result.queue.devices).toEqual(single.queue.devices);
  });

  it('includes every other device by ID, sorts MACs, and supports non-token responders', () => {
    const input = supervisorInput();
    input.devices = input.devices.slice(0, 4);
    input.maxMaster = 10;
    input.devices[0].mac = 10;
    input.devices[1].mac = 0;
    input.devices[2].mac = 5;
    input.devices[3].mac = 200;
    input.devices[3].role = 'responder';
    expect(mstpPollTargets(input.devices[0], input.devices)).toEqual([0, 5, 200]);
    const result = simulate(input);
    expect(result.offered).toBe(3);
    expect(result.queue.targets.map(target => target.targetMac)).toEqual([0, 5, 200]);
    expect(result.queue.targets.every(target => target.completed > 0)).toBe(true);
    expect(result.managerCount).toBe(3);
  });

  it('updates demand when targets or the per-target rate change and ignores listener demand', () => {
    const input = supervisorInput();
    const supervisor = input.devices[0];
    expect(mstpOfferedRate(supervisor, input.devices)).toBe(20);
    input.devices.pop();
    expect(mstpOfferedRate(supervisor, input.devices)).toBe(19);
    supervisor.pollsPerSecond = 2;
    expect(mstpOfferedRate(supervisor, input.devices)).toBe(38);
    expect(mstpOfferedRate(input.devices[1], input.devices)).toBe(0);
    expect(mstpPollTargets(input.devices[1], input.devices)).toEqual([]);
    supervisor.targetMode = 'single';
    expect(mstpOfferedRate(supervisor, input.devices)).toBe(2);
  });

  it('rejects an all-target poller with no other devices without requiring a single target MAC', () => {
    const input = supervisorInput();
    input.devices[0].targetMac = 255; // inactive single-target setting
    expect(simulate(input).offered).toBe(20);
    input.devices = input.devices.slice(0, 1);
    const result = calculateMstpThroughput(input);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('add another device');
  });

  it('keeps the supervisor frame budget in force as per-target load increases', () => {
    const input = supervisorInput();
    input.maxInfoFrames = 1;
    input.devices[0].pollsPerSecond = 10;
    input.queueDepth = 1;
    const result = simulate(input);
    expect(result.offered).toBe(200);
    expect(result.limited).toBe(true);
    expect(result.queue.rejected).toBeGreaterThan(0);
    expect(result.queue.devices[0].peakDepth).toBe(1);
    expect(result.queue.devices.slice(1).every(device => device.waiting === 0)).toBe(true);
    for (const target of result.queue.targets) {
      expect(target.offered).toBe(target.completed + target.rejected + target.timedOut + target.pending);
    }
    expect(result.queue.targets.reduce((sum, target) => sum + target.completed, 0)).toBe(result.queue.completed);
  });
});
