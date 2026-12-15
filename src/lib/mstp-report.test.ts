import { describe, expect, it } from 'vitest';
import { parseMstpConfig, mstpFilename } from './mstp-config';
import { createMstpScheduler } from './mstp-schedulers';
import { calculateMstpThroughput } from './mstp-throughput';
import { mstpFlowGraph } from './mstp-flow';
import { createMstpPdf } from './export-mstp-pdf';
import type { MstpDiagramImage } from './mstp-diagram-image';

const chart: MstpDiagramImage = { theme: 'light', scope: 'all', allNodes: false, width: 1120, height: 900,
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC',
  background: '#ffffff', panel: '#F1F5FA', text: '#2A2E3C', muted: '#4D5668' };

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
    expect(() => parseMstpConfig({ ...fixture(), version: 3 })).toThrow('version 1 or 2');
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
  it('exports a full-size chart followed by configuration, outcomes, scheduler results and router statistics', async () => {
    const raw = fixture();
    raw.input.devices = Array.from({ length: 80 }, (_, id) => ({ ...raw.input.devices[0], id, mac: id, name: `Station ${id}`, kind: id ? 'device' : 'router', role: id ? 'listener' : 'poller' }));
    raw.input.maxMaster = 79;
    const pdf = await createMstpPdf(parseMstpConfig(raw), chart);
    expect(pdf.getNumberOfPages()).toBeGreaterThan(5);
    const content = pdf.internal.pages.join('\n');
    for (const phrase of ['Campus trunk A', 'All work', 'Queue full: rejected', 'Station 79', 'External ingress', 'Model limits', 'ReadPropertyMultiple']) expect(content).toContain(phrase);
    pdf.setPage(1);
    expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(920);
    expect(pdf.internal.pageSize.getHeight()).toBeCloseTo(865);
    expect(pdf.output().startsWith('%PDF-')).toBe(true);
  });
  it('preserves the chosen scope, node view and dark appearance throughout the report', async () => {
    const pdf = await createMstpPdf(parseMstpConfig(fixture()), { ...chart, theme: 'dark', scope: 'scheduled', allNodes: true,
      background: '#191C26', text: '#FFFFFF', muted: '#C4C8D4' });
    const content = pdf.internal.pages.join('\n');
    expect(content).toContain('Scheduled requests | All configured nodes | Dark');
    // Every page starts with the dark surface, including continuation pages.
    for (const page of pdf.internal.pages.slice(1)) expect(String(page)).toContain('0.1 0.11 0.15 rg');
    await expect(createMstpPdf(parseMstpConfig(fixture()), { ...chart, dataUrl: null })).rejects.toThrow('Render the current');
  });
  it('keeps queue-outcome ribbons above destination nodes and labels in both detail views', () => {
    const input = parseMstpConfig(fixture()).input;
    const result = calculateMstpThroughput(input);
    if (!result.valid) throw new Error(result.errors.join(' '));
    for (const allNodes of [false, true]) for (const scope of ['scheduled', 'discovery', 'all'] as const) {
      const graph = mstpFlowGraph(result.queue, input, scope, allNodes);
      const destinations = graph.nodes.filter(n => n.stage === 2);
      if (!destinations.length) continue;
      const labelTop = Math.min(...destinations.map(n => n.y)) - 24;
      const bypasses = graph.links.filter(l => ['rejected', 'expiredWaiting', 'pendingWaiting'].includes(l.target));
      // Cubic control points share the endpoint Y values, so this bounds the
      // entire ribbon, not just its intersection with the destination column.
      for (const link of bypasses) expect(Math.max(link.sy, link.ty) + link.height).toBeLessThan(labelTop);
      for (const link of graph.links.filter(l => destinations.some(n => n.id === l.source))) {
        expect(Math.min(link.sy, link.ty)).toBeGreaterThan(labelTop);
      }
    }
  });
  it('attaches upper-source broadcast ribbons above lower-source ribbons regardless of scheduler order', () => {
    const raw = fixture();
    raw.input.devices[2].role = 'poller';
    raw.input.queueDepth = 100; raw.input.timeoutMs = 3000;
    raw.input.schedulers = [
      { ...createMstpScheduler(1, 0), targetMode: 'single', targetMac: 1, runs: 1 },
      { ...createMstpScheduler(2, 2, 'who-is'), runs: 1 },
      { ...createMstpScheduler(3, 0, 'who-is'), runs: 1 }
    ];
    const input = parseMstpConfig(raw).input;
    const result = calculateMstpThroughput(input);
    if (!result.valid) throw new Error(result.errors.join(' '));
    for (const allNodes of [false, true]) for (const scope of ['scheduled', 'discovery', 'all'] as const) {
      const graph = mstpFlowGraph(result.queue, input, scope, allNodes);
      for (const node of graph.nodes) {
        const incoming = graph.links.filter(l => l.target === node.id).sort((a, b) => a.ty - b.ty);
        for (let i = 1; i < incoming.length; i++) {
          expect(incoming[i - 1].sy + incoming[i - 1].height).toBeLessThanOrEqual(incoming[i].sy + 1e-9);
          expect(incoming[i - 1].ty + incoming[i - 1].height).toBeCloseTo(incoming[i].ty);
        }
      }
      if (scope === 'scheduled') {
        const upper = graph.links.find(l => l.source === 'queue-0' && l.target === 'broadcast')!;
        const lower = graph.links.find(l => l.source === (allNodes ? 'queue-2' : 'queue-devices') && l.target === 'broadcast')!;
        expect(upper.sy).toBeLessThan(lower.sy);
        expect(upper.ty).toBeLessThan(lower.ty);
      }
    }
  });
});
