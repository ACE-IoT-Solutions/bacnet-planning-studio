export interface SankeyInspectionTarget {
  id: string; kind: 'node' | 'link'; label: string; value: number;
  nodeId?: string; source?: string; target?: string; tone?: string;
}
export interface SankeyInspectionDetails {
  title: string; context: string;
  metrics: { label: string; value: string }[];
  notes: string[];
  breakdown?: { label: string; value: string }[];
  protocolDetails?: { label: string; value: string }[];
}
export const sankeyNodeKey = (id: string) => `node:${id}`;
export const sankeyLinkKey = (source: string, target: string, tone = 'neutral') => `link:${JSON.stringify([source,target,tone])}`;
export function inspectionTargets(nodes: readonly { id: string; label: string; value?: number; count?: number; tone?: string }[], links: readonly { source: string; target: string; value?: number; count?: number; tone?: string; label?:string }[]) {
  const labels = new Map(nodes.map(n => [n.id,n.label]));
  return [...nodes.map(n => ({ id: sankeyNodeKey(n.id), kind: 'node' as const, nodeId: n.id, label: n.label, value: n.value ?? n.count ?? 0, tone: n.tone })),
    ...links.map(l => ({ id: sankeyLinkKey(l.source,l.target,l.tone), kind: 'link' as const, source: l.source, target: l.target, label: l.label ?? `${labels.get(l.source)} → ${labels.get(l.target)}`, value: l.value ?? l.count ?? 0, tone: l.tone }))];
}
export function inspectionNeighborhood(selected: SankeyInspectionTarget | null, links: readonly { source: string; target: string; tone?: string }[]) {
  const nodes = new Set<string>(), edges = new Set<string>();
  if (!selected) return { nodes, edges };
  if (selected.kind === 'link') { nodes.add(selected.source!); nodes.add(selected.target!); edges.add(selected.id); }
  else {
    nodes.add(selected.nodeId!);
    for (const link of links) if (link.source === selected.nodeId || link.target === selected.nodeId) {
      nodes.add(link.source); nodes.add(link.target); edges.add(sankeyLinkKey(link.source,link.target,link.tone));
    }
  }
  return { nodes, edges };
}
export const inspectionShare = (value: number, total: number) => total ? `${(value/total*100).toFixed(1)}%` : '—';
