// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import MstpRequestFlow from './MstpRequestFlow.vue';
import { createMstpScheduler } from '../lib/mstp-schedulers';
import { calculateMstpThroughput, type MstpThroughputInput } from '../lib/mstp-throughput';

describe('request-flow source granularity', () => {
  it('switches external client detail independently of destination detail without creating separate router queues', async () => {
    const input: MstpThroughputInput = { baudRate: 38400, maxMaster: 2, maxInfoFrames: 10, confirmed: true,
      requestBytes: 16, responseBytes: 32, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 1,
      devices: [0,1,2].map(id => ({ id, mac: id, name: id ? `Device ${id}` : 'Router A', kind: id ? 'device' : 'router', role: id ? 'listener' : 'poller', targetMac: 1, pollsPerSecond: 0, maxInfoFrames: null })),
      schedulers: ['192.0.2.2:47808','192.0.2.3:47808'].map((label,id) => ({ ...createMstpScheduler(id,0), sourceEndpoint: 'external', externalSourceLabel: label, runs: 1 })) };
    const result = calculateMstpThroughput(input);
    if (!result.valid) throw new Error(result.errors.join(' '));
    const view = mount(MstpRequestFlow, { props: { input, queue: result.queue } });
    const labels = () => view.findAll('g[data-sankey-kind="node"]').map(n => n.attributes('aria-label') ?? '');
    expect(labels().some(s => s.startsWith('External via Router A:'))).toBe(true);
    await view.get('[aria-label="Request flow source detail"]').setValue('external');
    expect(labels().some(s => s.startsWith('192.0.2.2:47808:'))).toBe(true);
    expect(labels().some(s => s.startsWith('192.0.2.3:47808:'))).toBe(true);
    expect(labels().filter(s => s.startsWith('Router A queue:'))).toHaveLength(1);
    await view.get('[aria-label="Request flow node detail"]').setValue(true);
    expect(labels().some(s => s.startsWith('192.0.2.2:47808:'))).toBe(true);
    expect(view.get('svg').attributes('aria-label')).toContain('External request sources shown individually');
    await view.get('[aria-label="Request flow source detail"]').setValue('grouped');
    expect(labels().some(s => s.startsWith('External via Router A:'))).toBe(true);
    expect(labels().some(s => s.startsWith('192.0.2.2:47808:'))).toBe(false);
    view.unmount();
  });
});
