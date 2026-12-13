import { describe, expect, it } from 'vitest';
import { parseMstpConfig, mstpFilename } from './mstp-config';
import { createMstpScheduler } from './mstp-schedulers';
import { calculateMstpThroughput } from './mstp-throughput';
import { mstpFlowGraph } from './mstp-flow';
import { createMstpPdf } from './export-mstp-pdf';

function fixture() {
  return { format: 'bacnet-studio-mstp', version: 1, title: 'Campus trunk A', input: {
    baudRate: 38400, maxMaster: 3, maxInfoFrames: 1, confirmed: true, requestBytes: 20, responseBytes: 60,
    npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20, durationSeconds: 2,
    queueDepth: 2, timeoutMs: 30, timeoutScope: 'transaction',
    devices: Array.from({ length: 4 }, (_, id) => ({ id, name: id ? `Controller ${id}` : 'Router A', kind: id ? 'device' : 'router',
      role: id ? 'listener' : 'poller', mac: id, targetMac: id ? 0 : 1, targetMode: 'single', pollsPerSecond: 1, maxInfoFrames: null })),
    schedulers: [{ ...createMstpScheduler(7, 0), sourceEndpoint: 'external', intervalSeconds: .01 },
      { ...createMstpScheduler(8, 0), sourceEndpoint: 'local', intervalSeconds: .02 },
      { ...createMstpScheduler(9, 0, 'who-is'), intervalSeconds: .1 },
      { ...createMstpScheduler(10, 0, 'read-property-multiple'), enabled: false }]
  } };
}

describe('MS/TP configuration and report', () => {
  it('round trips full settings, disabled schedulers, profiles, routers, and deadlines through JSON', () => {
    const config = parseMstpConfig(fixture());
    expect(parseMstpConfig(JSON.parse(JSON.stringify(config)))).toEqual(config);
    expect(config.input.schedulers[0].sourceEndpoint).toBe('external');
    expect(config.input.schedulers[3].enabled).toBe(false);
    expect(mstpFilename('../../Campus trunk / A')).toBe('campus-trunk-a');
  });
  it('rejects incompatible files and invalid topology before any state replacement', () => {
    expect(() => parseMstpConfig({ ...fixture(), version: 2 })).toThrow('version 1');
    const duplicate = fixture(); duplicate.input.devices[1].id = 0;
    expect(() => parseMstpConfig(duplicate)).toThrow('unique');
    const mac = fixture(); mac.input.devices[1].mac = 0;
    expect(() => parseMstpConfig(mac)).toThrow('duplicate MAC');
    const bad = fixture(); (bad.input as Record<string, unknown>).baudRate = '38400';
    expect(() => parseMstpConfig(bad)).toThrow('invalid number');
    const endpoint = fixture(); endpoint.input.schedulers[0].sourceId = 1;
    expect(() => parseMstpConfig(endpoint)).toThrow('ingress router');
    expect(() => parseMstpConfig(null)).toThrow();
  });
  it('conserves outcomes at every source/queue/destination, carving losses out at their actual stage', () => {
    const input = parseMstpConfig(fixture()).input;
    const result = calculateMstpThroughput(input);
    if (!result.valid) throw new Error(result.errors.join(' '));
    for (const t of result.queue.targets) {
      expect(t.offered).toBe(t.completed + t.rejected + t.expiredWaiting + t.expiredInFlight + t.waiting + t.inFlight);
      expect(t.pending).toBe(t.waiting + t.inFlight);
      expect(t.timedOut).toBe(t.expiredWaiting + t.expiredInFlight);
    }
    for (const scope of ['scheduled', 'discovery', 'all'] as const) {
      const graph = mstpFlowGraph(result.queue, input, scope);
      for (const node of graph.nodes) {
        const incoming = graph.links.filter(l => l.target === node.id).reduce((s, l) => s + l.count, 0);
        const outgoing = graph.links.filter(l => l.source === node.id).reduce((s, l) => s + l.count, 0);
        if (node.stage > 0) expect(incoming).toBe(node.count);
        if (node.stage < 3) expect(outgoing).toBe(node.count);
      }
      expect(graph.nodes.filter(n => n.stage === 3).reduce((s, n) => s + n.count, 0)).toBe(graph.total);
      for (const key of ['rejected', 'expiredWaiting', 'pendingWaiting']) expect(graph.links.filter(l => l.target === key).every(l => l.source.startsWith('queue-'))).toBe(true);
      expect(graph.links.filter(l => l.target === 'expiredFlight').every(l => !l.source.startsWith('queue-'))).toBe(true);
    }
    const graph = mstpFlowGraph(result.queue, input, 'scheduled');
    expect(graph.links.some(l => l.source === 'external-0' && l.target === 'queue-0')).toBe(true);
    expect(graph.links.some(l => l.source === 'local-0' && l.target === 'queue-0')).toBe(true);
    const detail = mstpFlowGraph(result.queue, input, 'all', true);
    expect(detail.nodes.filter(n => n.stage === 2).map(n => n.id)).toEqual(expect.arrayContaining(['target-0', 'target-1', 'target-2', 'target-3']));
  });
  it('exports a paginated vector PDF containing configuration, outcomes, scheduler results and router statistics', async () => {
    const raw = fixture();
    raw.input.devices = Array.from({ length: 80 }, (_, id) => ({ ...raw.input.devices[0], id, mac: id, name: `Station ${id}`, kind: id ? 'device' : 'router', role: id ? 'listener' : 'poller' }));
    raw.input.maxMaster = 79;
    const pdf = await createMstpPdf(parseMstpConfig(raw));
    expect(pdf.getNumberOfPages()).toBeGreaterThan(5);
    const output = pdf.output();
    for (const phrase of ['Campus trunk A', 'All-work flow', 'Queue full: rejected', 'Station 79', 'External ingress', 'Model limits', 'ReadPropertyMultiple']) expect(output).toContain(phrase);
    expect(output.startsWith('%PDF-')).toBe(true);
  });
});
