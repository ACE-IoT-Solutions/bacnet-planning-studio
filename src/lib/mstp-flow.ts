import type { simulateMstpQueue } from './mstp-queue';
import type { MstpThroughputInput } from './mstp-throughput';
export type MstpQueue = ReturnType<typeof simulateMstpQueue>;
export type FlowScope = 'scheduled' | 'discovery' | 'all';
export type FlowSourceDetail = 'grouped' | 'external';
export function mstpFlow(queue: MstpQueue, scope: FlowScope = 'scheduled') {
  const a = queue.scheduled, b = queue.discovery;
  const counts = scope === 'all' ? { offered: a.offered + b.offered, completed: a.completed + b.completed,
    rejected: a.rejected + b.rejected, expiredWaiting: a.expiredWaiting + b.expiredWaiting,
    expiredInFlight: a.expiredInFlight + b.expiredInFlight, pending: a.pending + b.pending } : queue[scope];
  const outcomes = [
    { key: 'completed', label: 'Completed', count: counts.completed, tone: 'good' },
    { key: 'rejected', label: 'Queue full: rejected', count: counts.rejected, tone: 'bad' },
    { key: 'expiredWaiting', label: 'Expired while queued', count: counts.expiredWaiting, tone: 'bad' },
    { key: 'expiredInFlight', label: 'Expired in flight', count: counts.expiredInFlight, tone: 'bad' },
    { key: 'pending', label: 'Pending at sample end', count: counts.pending, tone: 'warning' }
  ];
  return { offered: counts.offered, outcomes };
}

export interface FlowNode { id: string; label: string; stage: number; count: number; tone: string; x: number; y: number; height: number }
export interface FlowLink { source: string; target: string; count: number; tone: string; sy: number; ty: number; height: number; sx: number; tx: number; path: string; contributions: {targetIndex:number;count:number}[] }
/** Aggregate actual request outcomes into an acyclic source -> queue -> dispatch -> outcome graph. */
export function mstpFlowGraph(queue: MstpQueue, input: MstpThroughputInput, scope: FlowScope, allNodes = false, sourceDetail: FlowSourceDetail = 'grouped') {
  const nodeMap = new Map<string, Omit<FlowNode, 'x' | 'y' | 'height'>>();
  const edgeMap = new Map<string, { source: string; target: string; count: number; tone: string; contributions:{targetIndex:number;count:number}[] }>();
  function node(id: string, label: string, stage: number, tone = 'neutral') {
    if (!nodeMap.has(id)) nodeMap.set(id, { id, label, stage, tone, count: 0 });
    return id;
  }
  let targetIndex = -1;
  function edge(source: string, target: string, count: number, tone = 'neutral') {
    if (!count) return;
    const key = `${source}>${target}:${tone}`;
    const existing = edgeMap.get(key);
    if (existing) { existing.count += count; existing.contributions.push({targetIndex,count}); }
    else edgeMap.set(key, { source, target, count, tone, contributions:[{targetIndex,count}] });
  }
  for (const t of queue.targets) {
    targetIndex++;
    if (!t.offered || scope === 'scheduled' && t.service === 'i-am' || scope === 'discovery' && t.service !== 'i-am') continue;
    const device = input.devices.find(d => d.id === t.sourceId)!;
    const scheduler = input.schedulers?.find(s => String(s.id) === t.schedulerId);
    const externalSource = scheduler?.sourceEndpoint === 'external' && t.service !== 'i-am';
    const group = allNodes || device.kind === 'router' ? String(device.id) : 'devices';
    const identity = scheduler?.externalSourceLabel?.trim();
    const individualExternal = externalSource && sourceDetail === 'external';
    const externalKey = individualExternal ? identity ? `external-source-${JSON.stringify(identity)}` : `external-unknown-${device.id}` : `external-${device.id}`;
    const externalLabel = individualExternal ? identity || `Unknown external via ${device.name}` : `External via ${device.name}`;
    const origin = node(externalSource ? externalKey : `local-${group}`,
      externalSource ? externalLabel : allNodes || device.kind === 'router' ? `Local: ${device.name}` : 'Local devices', 0);
    const queued = node(`queue-${group}`, allNodes || device.kind === 'router' ? `${device.name} queue` : 'Device queues', 1);
    edge(origin, queued, t.offered);
    const rejected = node('rejected', 'Queue full: rejected', 3, 'bad');
    const expiredWaiting = node('expiredWaiting', 'Expired while queued', 3, 'bad');
    const pendingWaiting = node('pendingWaiting', 'Pending in queue', 3, 'warning');
    edge(queued, rejected, t.rejected, 'bad'); edge(queued, expiredWaiting, t.expiredWaiting, 'bad'); edge(queued, pendingWaiting, t.waiting, 'warning');
    const externalTarget = scheduler?.targetMode === 'external' && t.service !== 'i-am';
    const target = input.devices.find(d => d.mac === t.targetMac);
    const broadcast = t.targetMac === (input.protocol === 'arc156' ? 0 : 255);
    const destKey = externalTarget ? `remote-${t.targetMac}` : broadcast ? 'broadcast' : allNodes || target?.kind === 'router' ? `target-${t.targetMac}` : 'target-devices';
    const destination = node(destKey, externalTarget ? `External via ${target?.name ?? t.targetMac}` : broadcast ? 'Global broadcast' : allNodes || target?.kind === 'router' ? `${target?.name ?? 'Station'} (MAC ${t.targetMac})` : input.protocol === 'arc156' ? 'ARC156 devices' : 'MS/TP devices', 2);
    const completed = node('completed', 'Completed', 3, 'good');
    const expiredFlight = node('expiredFlight', 'Expired in flight', 3, 'bad');
    const pendingFlight = node('pendingFlight', 'Pending in flight', 3, 'warning');
    // Keep each outcome separate through dispatch so failure ribbons remain visible.
    for (const [outcome, count, tone] of [[completed, t.completed, 'good'], [expiredFlight, t.expiredInFlight, 'bad'], [pendingFlight, t.inFlight, 'warning']] as const) {
      edge(queued, destination, count, tone); edge(destination, outcome, count, tone);
    }
  }
  const edges = [...edgeMap.values()];
  const incomingCounts = new Map<string, number>(), outgoingCounts = new Map<string, number>();
  for (const e of edges) {
    incomingCounts.set(e.target, (incomingCounts.get(e.target) ?? 0) + e.count);
    outgoingCounts.set(e.source, (outgoingCounts.get(e.source) ?? 0) + e.count);
  }
  for (const n of nodeMap.values()) n.count = Math.max(incomingCounts.get(n.id) ?? 0, outgoingCounts.get(n.id) ?? 0);
  const total = [...nodeMap.values()].filter(n => n.stage === 0).reduce((s, n) => s + n.count, 0);
  const scale = total ? 270 / total : 0;
  const nodes: FlowNode[] = [];
  let height = 400;
  const queueOutcomes = new Set(['rejected', 'expiredWaiting', 'pendingWaiting']);
  function layout(stage: number, top: number, include = (_id: string) => true) {
    let y = top;
    for (const n of nodeMap.values()) {
      if (n.stage !== stage || !include(n.id) || !n.count) continue;
      const h = Math.max(24, n.count * scale);
      nodes.push({ ...n, x: [24, 300, 590, 890][stage]!, y, height: h });
      y += h + 34;
    }
    height = Math.max(height, y + 10);
    return y;
  }
  layout(0, 70);
  layout(1, 70);
  const bypassBottom = layout(3, 70, id => queueOutcomes.has(id));
  const queueNodes = new Map(nodes.filter(n => n.stage === 1).map(n => [n.id, n]));
  const queueOffsets = new Map<string, number>();
  let bypassSourceBottom = 70;
  for (const edge of edges) {
    const source = queueNodes.get(edge.source);
    if (!source) continue;
    const offset = queueOffsets.get(source.id) ?? 0;
    const end = offset + edge.count * scale;
    if (queueOutcomes.has(edge.target)) {
      bypassSourceBottom = Math.max(bypassSourceBottom, source.y + (source.height - source.count * scale) / 2 + end);
    }
    queueOffsets.set(source.id, end);
  }
  // Queue outcomes skip dispatch. Reserve an upper corridor for their entire
  // Bézier envelope, including their queue-side endpoints, so they cannot run
  // through destination bars or labels. Dispatched outcomes share the lower lane.
  const dispatchTop = bypassBottom > 70 ? Math.max(bypassSourceBottom, bypassBottom) + 24 : 70;
  layout(2, dispatchTop);
  layout(3, dispatchTop, id => !queueOutcomes.has(id));
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const usedOut = new Map<string, number>();
  const incoming = new Map<string, FlowLink[]>();
  const links: FlowLink[] = edges.map(e => {
    const source = nodeById.get(e.source)!, target = nodeById.get(e.target)!;
    const h = e.count * scale;
    const sy = source.y + (source.height - source.count * scale) / 2 + (usedOut.get(source.id) ?? 0);
    usedOut.set(source.id, (usedOut.get(source.id) ?? 0) + h);
    const link = { ...e, sx: source.x + 14, tx: target.x, sy, ty: 0, height: h, path: '' };
    if (!incoming.has(target.id)) incoming.set(target.id, []);
    incoming.get(target.id)!.push(link);
    return link;
  });
  // Stack each destination's inputs in the same vertical order as their source
  // ports. Capture/scheduler insertion order can put an upper source underneath
  // a lower one, creating a crossover that conveys no additional information.
  for (const target of nodes) {
    let ty = target.y + (target.height - target.count * scale) / 2;
    for (const link of (incoming.get(target.id) ?? []).sort((a, b) => a.sy - b.sy)) {
      link.ty = ty;
      ty += link.height;
    }
  }
  for (const link of links) {
    const { sx, tx, sy, ty, height: h } = link, cx = (sx + tx) / 2;
    link.path = `M ${sx} ${sy} C ${cx} ${sy} ${cx} ${ty} ${tx} ${ty} L ${tx} ${ty + h} C ${cx} ${ty + h} ${cx} ${sy + h} ${sx} ${sy + h} Z`;
  }
  return { nodes, links, total, width: 1120, height };
}
