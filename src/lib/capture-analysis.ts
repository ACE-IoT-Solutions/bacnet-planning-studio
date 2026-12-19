import { layoutSankey, type SankeyLink, type SankeyNode } from './sankey';
import type { CaptureFrame, DecodedCapture, IpCaptureAddress, IpCaptureFrame } from './mstp-capture';
import { protocolName, bvlcLabel, bvlcRejected, malformedCategory, captureProtocolFacts, type CaptureFact } from './capture-protocol';
export type CaptureScope = 'all' | `mstp:${number}` | `ip:${number}`;
export interface CapturePlotOptions { includeOther?: boolean; includeControl?: boolean; includeBvlcControl?: boolean; categories?: 'service' | 'family' | 'message' | 'delivery' | 'bvlc'; endpointGroup?: 'endpoint' | 'host' | 'network' }
export interface CaptureTraffic { source: string; category: string; destination: string; count: number; bad: boolean; firstSeen?: number; lastSeen?: number; timestamped?: number; facts?: (CaptureFact & { count: number })[]; factsOmitted?: boolean }
function upstreamServiceLabel(name: string | null | undefined) {
  if (!name?.trim() || /^unknown_(?:unconfirmed|confirmed)_\d+$/i.test(name)) return undefined;
  return protocolName(name);
}
export function captureScopes(decoded: DecodedCapture) {
  return [{ id: 'all' as CaptureScope, label: 'Entire capture' },
    ...decoded.interfaces.map(i => ({ id: `mstp:${i.id}` as CaptureScope, label: `MS/TP interface ${i.id}` })),
    ...(decoded.ipInterfaces ?? []).map(i => ({ id: `ip:${i.id}` as CaptureScope, label: `BACnet/IP interface ${i.id}` }))];
}
export function captureCategory(f: CaptureFrame | IpCaptureFrame): string {
  if (f.malformed) return malformedCategory(f);
  if (f.segmented) return 'Segmented BACnet APDUs';
  if (f.kind === 'error') return f.messageType ? `BACnet ${protocolName(f.messageType)}` : 'BACnet Error / Reject / Abort';
  if (f.kind === 'network') return f.networkMessageName ? `Network · ${protocolName(f.networkMessageName.toLowerCase())}` : 'BACnet network messages';
  if (f.kind === 'bvlc') return bvlcLabel('bvlc' in f ? f.bvlc : undefined);
  if (f.messageType === 'segment-ack') return 'Segment acknowledgments';
  if (f.kind === 'unconfirmed') return upstreamServiceLabel(f.serviceName) ?? ({ 0: 'I-Am', 8: 'Who-Is', 1: 'I-Have', 7: 'Who-Has' } as Record<number, string>)[f.service ?? -1] ?? `Unconfirmed service ${f.service ?? '?'}`;
  if (f.kind === 'request' || f.kind === 'reply') {
    const name = upstreamServiceLabel(f.serviceName) ?? ({ 12: 'ReadProperty', 14: 'ReadPropertyMultiple', 15: 'WriteProperty', 16: 'WritePropertyMultiple', 5: 'SubscribeCOV' } as Record<number, string>)[f.service ?? -1] ?? `Service ${f.service ?? '?'}`;
    return `${name} ${f.kind === 'request' ? 'requests' : 'replies'}`;
  }
  if ('type' in f) return ({ 0: 'Token', 1: 'Poll For Master', 2: 'Reply To Poll For Master', 3: 'Test requests', 4: 'Test replies', 7: 'Reply Postponed' } as Record<number, string>)[f.type] ?? (f.kind ? 'Other BACnet APDUs' : 'Other MS/TP frames');
  return 'Other BACnet APDUs';
}
function logical(a: IpCaptureAddress) {
  if (a.kind === 'global-broadcast') return 'Global broadcast';
  if (a.kind === 'local-broadcast') return 'Local broadcast';
  if (a.kind === 'remote-broadcast') return `Network ${a.network} broadcast`;
  if (a.network === null && /^[a-f\d]{12}$/i.test(a.mac)) {
    const b = a.mac.match(/../g)!.map(v => parseInt(v, 16));
    return `${b.slice(0, 4).join('.')}:${b[4] * 256 + b[5]}`;
  }
  if (a.network === null && /^[a-f\d]{6}$/i.test(a.mac)) return `VMAC ${a.mac.match(/../g)!.join(':')}`;
  if (a.network === null && /^[a-f\d]{36}$/i.test(a.mac)) return `[${a.mac.slice(0,32).match(/.{4}/g)!.join(':')}]:${parseInt(a.mac.slice(32),16)}`;
  return `Network ${a.network ?? '?'} MAC ${a.mac}`;
}
export function selectedCaptureFrames(decoded: DecodedCapture, scope: CaptureScope) {
  return { serial: scope === 'all' || scope.startsWith('mstp:') ? decoded.frames.filter(f => scope === 'all' || scope === `mstp:${f.interface}`) : [],
    ip: scope === 'all' || scope.startsWith('ip:') ? (decoded.ipFrames ?? []).filter(f => scope === 'all' || scope === `ip:${f.interface}`) : [] };
}
export function captureTraffic(decoded: DecodedCapture, scope: CaptureScope = 'all', endpoints: 'wire' | 'logical' = 'wire', options: CapturePlotOptions = {}) {
  const selected = selectedCaptureFrames(decoded, scope), rows = new Map<string, CaptureTraffic>();
  function add(source: string, category: string, destination: string, count = 1, bad = false, time?: number | null, facts: CaptureFact[] = []) {
    const key = JSON.stringify([source, category, destination, bad]); const old = rows.get(key);
    const row: CaptureTraffic = old ?? { source, category, destination, count: 0, bad, timestamped: 0 };
    row.bad ||= bad;
    if (facts.length) {
      row.facts ??= [];
      for (const fact of facts) { const old = row.facts.find(v => v.label === fact.label && v.value === fact.value); if (old) old.count += count;
        else if (row.facts.length < 32) row.facts.push({ ...fact, count }); else row.factsOmitted = true; }
    }
    row.count += count;
    if (time != null && Number.isFinite(time)) { row.timestamped = (row.timestamped ?? 0) + count; row.firstSeen = Math.min(row.firstSeen ?? time,time); row.lastSeen = Math.max(row.lastSeen ?? time,time); }
    if (!old) rows.set(key,row);
  }
  const control = (f: CaptureFrame | IpCaptureFrame) => 'type' in f && [0,1,2,3,4,7].includes(f.type) && !f.kind;
  const category = (f: CaptureFrame | IpCaptureFrame) => {
    if (!options.categories || options.categories === 'service') return captureCategory(f);
    if (f.malformed) return malformedCategory(f);
    if (options.categories === 'bvlc') return 'outerSource' in f ? bvlcLabel(f.bvlc) : `Native MS/TP · ${captureCategory(f)}`;
    if (f.kind === 'error') return captureCategory(f);
    if (f.kind === 'bvlc') return options.categories === 'family' ? 'BVLC / BBMD management' : bvlcLabel('bvlc' in f ? f.bvlc : undefined);
    if (options.categories === 'delivery') {
      if (control(f)) return 'MS/TP link control';
      const broadcast = 'destinationAddress' in f ? f.broadcastDelivery || f.destinationAddress.kind !== 'station' : f.destination === 255 || f.logicalDestination?.mac === '';
      const routed = 'sourceAddress' in f ? f.sourceAddress.network !== null || f.destinationAddress.network !== null : f.logicalSource?.network != null || f.logicalDestination?.network != null;
      return `${routed ? 'Routed' : 'Local'} ${broadcast ? 'broadcast' : 'unicast'}`;
    }
    if (control(f)) return 'MS/TP link control';
    if (f.kind === 'network') return 'BACnet network management';
    if (options.categories === 'message') return f.messageType && ['simple-ack','complex-ack','segment-ack'].includes(f.messageType) ? protocolName(f.messageType.replaceAll('-', '_')) : ({ request: 'Confirmed requests', reply: 'Acknowledgments / replies', unconfirmed: 'Unconfirmed services', other: 'Other BACnet APDUs' } as Record<string,string>)[f.kind ?? 'other'];
    if (f.kind === 'unconfirmed' && [0,1,7,8].includes(f.service ?? -1)) return 'Device / object discovery';
    if (f.kind === 'unconfirmed' && [6,9].includes(f.service ?? -1)) return 'Time synchronization';
    if ((f.kind === 'unconfirmed' ? [2,11] : [1,5,28]).includes(f.service ?? -1)) return 'COV services';
    if (f.kind !== 'unconfirmed' && [12,14].includes(f.service ?? -1)) return 'Property reads';
    if (f.kind !== 'unconfirmed' && [15,16].includes(f.service ?? -1)) return 'Property writes';
    return 'Other BACnet services';
  };
  const grouped = (label: string, address?: CaptureFrame['logicalSource'], serialInterface?: number) => {
    if (options.endpointGroup === 'network') {
      if (endpoints === 'logical' && address?.network != null) return address.network === 65535 ? 'Global broadcast' : `BACnet network ${address.network}`;
      if (serialInterface !== undefined) return `MS/TP interface ${serialInterface}`;
      const ip = /^(\d+\.\d+\.\d+)\.\d+(?::\d+)?$/.exec(label);
      if (ip && !label.startsWith('255.')) return `${ip[1]}.0/24 (address group)`;
    }
    if (options.endpointGroup === 'host') {
      if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(label)) return label.slice(0, label.lastIndexOf(':'));
      if (/^\[.+\]:\d+$/.test(label)) return label.slice(0, label.lastIndexOf(':'));
    }
    return label;
  };
  for (const f of selected.serial) {
    if (options.includeControl === false && control(f)) continue;
    const address = (mac: number, a: CaptureFrame['logicalSource']) => endpoints === 'logical' && a ? `Network ${a.network ?? '?'} MAC ${a.mac || 'broadcast'}` : `MS/TP ${f.interface} · ${mac === 255 ? 'Broadcast' : `MAC ${mac}`}`;
    add(grouped(address(f.source, f.logicalSource), f.logicalSource, f.interface), category(f), grouped(address(f.destination, f.logicalDestination), f.logicalDestination, f.interface), 1, !!f.malformed || f.kind === 'error', f.time, captureProtocolFacts(f));
  }
  for (const f of selected.ip) {
    if (options.includeBvlcControl === false && f.kind === 'bvlc') continue;
    add(grouped(endpoints === 'logical' ? logical(f.sourceAddress) : f.outerSource, f.sourceAddress), category(f), grouped(endpoints === 'logical' ? logical(f.destinationAddress) : f.outerDestination, f.destinationAddress), 1, !!f.malformed || f.kind === 'error' || bvlcRejected(f), f.time, captureProtocolFacts(f));
  }
  const excluded = Math.max(0, decoded.totalPackets - decoded.frames.length - (decoded.ipFrames?.length ?? 0));
  if (options.includeOther && scope === 'all' && excluded) add('Unattributed records', 'Other / not decoded or excluded', 'Unattributed destinations', excluded);
  return [...rows.values()];
}
export function captureTrafficData(traffic: CaptureTraffic[], endpointLimit = 15) {
  const totals = (field: 'source' | 'destination') => { const map = new Map<string, number>(); for (const r of traffic) map.set(r[field], (map.get(r[field]) ?? 0) + r.count); return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const sources = totals('source'), destinations = totals('destination');
  const selectedSources = new Set(sources.slice(0, endpointLimit).map(r => r[0])), selectedDestinations = new Set(destinations.slice(0, endpointLimit).map(r => r[0]));
  const nodes = new Map<string, { id: string; label: string; stage: number; count: number; rows:number[] }>();
  const edges = new Map<string, { source: string; target: string; count: number; bad: boolean; rows:number[] }>();
  function node(stage: number, label: string, grouped = false) { const id = JSON.stringify([stage, grouped, label]); if (!nodes.has(id)) nodes.set(id, { id, label, stage, count: 0, rows: [] }); return id; }
  function edge(source: string, target: string, count: number, bad: boolean, rowIndex:number) { const id = JSON.stringify([source, target, bad]); const old = edges.get(id); if (old) {old.count += count;old.rows.push(rowIndex);} else edges.set(id, { source, target, count, bad, rows:[rowIndex] }); }
  for (const [rowIndex,row] of traffic.entries()) {
    const source = node(0, selectedSources.has(row.source) ? row.source : 'Other sources', !selectedSources.has(row.source));
    const category = node(1, row.category), destination = node(2, selectedDestinations.has(row.destination) ? row.destination : 'Other destinations', !selectedDestinations.has(row.destination));
    nodes.get(source)!.count += row.count; nodes.get(category)!.count += row.count; nodes.get(destination)!.count += row.count;
    for (const id of [source,category,destination]) nodes.get(id)!.rows.push(rowIndex);
    edge(source, category, row.count, row.bad,rowIndex); edge(category, destination, row.count, row.bad,rowIndex);
  }
  const total = traffic.reduce((sum, r) => sum + r.count, 0);
  const ordered = [...nodes.values()].sort((a, b) => a.stage - b.stage || b.count - a.count || a.label.localeCompare(b.label));
  const order = new Map(ordered.map((n, index) => [n.id, index]));
  const links: (SankeyLink & {rows:number[]})[] = [...edges.values()].sort((a, b) => order.get(a.source)! - order.get(b.source)! || order.get(a.target)! - order.get(b.target)!).map(e => ({ source: e.source, target: e.target, value: e.count, tone: e.bad ? 'danger' : 'neutral', rows:e.rows }));
  const chartNodes: (SankeyNode & {rows:number[]})[] = ordered.map(({id,label,stage,rows}) => ({id,label,stage,rows,tone: stage === 1 && (label.startsWith('Malformed BACnet') || label === 'BACnet Error / Reject / Abort') ? 'danger' : 'neutral'}));
  return { nodes: chartNodes, links, categories: ordered.filter(n => n.stage === 1).map(n => ({ label: n.label, count: n.count })), total, sourceCount: sources.length, destinationCount: destinations.length };
}
export function captureTrafficGraph(traffic: CaptureTraffic[], endpointLimit = 15) {
  const data = captureTrafficData(traffic, endpointLimit), graph = layoutSankey(data.nodes, data.links, 3);
  return { ...data, ...graph, nodes: graph.nodes.map(n => ({ ...n, count: n.value })), links: graph.links.map(l => ({ ...l, count: l.value })) };
}
