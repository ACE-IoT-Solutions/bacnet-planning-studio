import { createMstpScheduler, MSTP_SERVICES, type MstpService } from './mstp-schedulers';
import type { MstpConfig } from './mstp-config';
import type { MstpTrafficDevice } from './mstp-throughput';
import { createArc156Settings } from './serial-timing';
import { groupCaptureSchedule } from './mstp-workload-groups';

export interface CaptureAddress { network: number | null; mac: string; label?: string }
export interface CaptureFrame {
  time: number | null; interface: number; type: number; source: number; destination: number; length: number;
  kind?: 'request' | 'unconfirmed' | 'reply' | 'error' | 'network' | 'bvlc' | 'other'; service?: number | null; invoke?: number | null;
  messageType?: string; networkMessageName?: string | null; npduError?: string;
  segmentation?: { segmented: boolean; more_follows: boolean; sequence_number: number | null; proposed_window_size: number | null };
  /** Upstream service identity; unknown choices keep their numeric fallback. */
  serviceName?: string | null;
  segmented?: boolean; malformed?: boolean; signature?: string; npduBytes?: number; apduBytes?: number;
  whoIsLow?: number | null; whoIsHigh?: number | null;
  logicalSource?: CaptureAddress; logicalDestination?: CaptureAddress; deviceInstance?: number; vendorId?: number;
  /** Upstream skipped-record count; a change breaks contiguous capture evidence. */
  captureEpoch?: number;
}
export interface DecodedCapture {
  decoder: string; version: string; totalPackets: number; invalidPackets: number; unsupportedPackets: number;
  skippedPackets?: number; skipReasons?: Record<string, number>; captureStoppedEarly?: boolean;
  interfaces: { id: number; linkType: number }[]; frames: CaptureFrame[];
  ipInterfaces?: { id: number; linkType: number }[]; ipFrames?: IpCaptureFrame[];
}
export function captureRecoveryWarnings(decoded: DecodedCapture): string[] {
  const warnings: string[] = [];
  if (decoded.skippedPackets) {
    const reasons = Object.entries(decoded.skipReasons ?? {}).filter(([, count]) => count > 0).map(([reason, count]) => `${count} ${reason}`).join('; ');
    warnings.push(`Capture recovery flagged or skipped ${decoded.skippedPackets} damaged packet record(s)${reasons ? ` (${reasons})` : ''}. Classified malformed observations can remain visible in packet analysis; only usable packets contribute to simulator workloads. These diagnostics may overlap the invalid/unsupported counts.`);
  }
  if (decoded.captureStoppedEarly) warnings.push('Capture processing stopped early because the next record boundary could not be trusted. Earlier usable traffic was retained; the number of remaining packets is unknown. Inferred devices and workloads may be incomplete.');
  return warnings;
}
export interface IpCaptureAddress extends CaptureAddress { kind: 'station' | 'local-broadcast' | 'remote-broadcast' | 'global-broadcast' }
export interface CaptureBvlc {
  bvlc_type: number | null; function: { code: number; name: string; defined: boolean } | null;
  declared_length: number | null; captured_length: number;
  source_vmac: number[] | null; destination_vmac: number[] | null;
  details: { status: 'decoded' | 'unsupported' | 'malformed'; data: {
    kind?: string; code?: number; name?: string; ttl?: number; error?: string; original_address?: string;
    address?: string; target_vmac?: number[]; entries?: { address: string; mask?: string; ttl?: number; remaining?: number }[];
  } };
  npdu_error: string | null; npdu: { length: number; header_length: number | null; payload_length: number | null } | null;
}
export interface IpCaptureFrame extends Omit<CaptureFrame, 'source' | 'destination' | 'type' | 'length'> {
  sourceAddress: IpCaptureAddress; destinationAddress: IpCaptureAddress;
  outerSource: string; outerDestination: string; originEndpoint: string;
  broadcastDelivery?: boolean; networkMessageType?: number; announcedNetworks?: number[];
  bvlc?: CaptureBvlc;
}
export interface CaptureWorkload {
  id: number; name: string; signature: string; source: string; destination: string; service: MstpService;
  count: number; retries: number; replies: number; errors: number; postponed: number;
  firstSeconds: number; lastSeconds: number; meanIntervalSeconds: number | null; medianIntervalSeconds: number | null;
  minIntervalSeconds: number | null; maxIntervalSeconds: number | null; meanResponseMs: number | null;
  requestBytes: number; responseBytes: number; responseSizeObserved: boolean;
}
export interface CaptureNodeEvidence {
  mac: number; instance: number | null; vendorId: number | null; tokenSeen: boolean; router: boolean;
  maxInfoFramesLowerBound: number; maxMasterLowerBound: number; maxMasterWrap: number | null;
}
export interface CaptureEvidence {
  perspective?: 'mstp' | 'ip'; network?: number; routerEndpoint?: string; routerMac?: number;
  filename: string; sha256: string; decoder: string; decoderVersion: string; interfaceId: number; durationSeconds: number;
  packets: number; validFrames: number; invalidPackets: number; unsupportedPackets: number; timestampMissing: number;
  requests: number; retries: number; unsupportedRequests: number; unmatchedReplies: number; postponedFrames: number;
  nodes: CaptureNodeEvidence[]; workloads: CaptureWorkload[]; warnings: string[];
}
export interface CaptureOptions { interfaceId: number; baudRate: number; intervalStatistic: 'mean' | 'median'; includeSingletons: boolean; repeat: boolean; grouping?: 'aggressive' | 'detailed'; perspective?: 'mstp' | 'ip'; network?: number | null; routerEndpoint?: string | null; routerMac?: number; includeGlobalBroadcasts?: boolean }
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const median = (xs: number[]) => { const sorted = [...xs].sort((a, b) => a - b); const n = sorted.length; return (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2; };
const serviceOf = (f: CaptureFrame): MstpService | undefined => f.kind === 'request'
  ? ({ 12: 'read-property', 14: 'read-property-multiple', 15: 'write-property' } as const)[f.service as 12 | 14 | 15]
  : f.kind === 'unconfirmed' && f.service === 8 ? 'who-is' : undefined;
const address = (a: CaptureAddress | undefined, mac: number) => a ? a.label ?? `${a.network}:${a.mac || 'broadcast'}` : `MAC ${mac}`;
function routed(a: CaptureAddress | undefined) { return Boolean(a && a.network !== 65535 && a.mac); }
interface Exchange { frame: CaptureFrame; time: number; reply?: CaptureFrame; postponed: boolean; retries: number }
interface Group { service: MstpService; sourceId: number; targetMac: number; sourceExternal: boolean; targetExternal: boolean; exchanges: Exchange[]; signature: string; postponed: boolean }

/** Convert wire observations into periodic planning workloads. It deliberately
 * does not turn observed transaction latency into a device processing delay. */
export function inferMstpCapture(decoded: DecodedCapture, filename: string, sha256: string, options: CaptureOptions): { config: MstpConfig; evidence: CaptureEvidence } {
  const selected = decoded.frames.filter(f => f.interface === options.interfaceId);
  const timed = selected.filter((f): f is CaptureFrame & { time: number } => f.time !== null && Number.isFinite(f.time));
  if (timed.length < 2) throw new Error('This interface needs at least two timestamped, valid MS/TP frames.');
  // Capture order can differ from timestamp order; token/PFM evidence follows wire order.
  const first = timed.reduce((t, f) => Math.min(t, f.time), Infinity);
  const last = timed.reduce((t, f) => Math.max(t, f.time), -Infinity);
  const duration = last - first;
  if (duration <= 0) throw new Error('The capture has no measurable duration.');
  const nodes = new Map<number, CaptureNodeEvidence>();
  const node = (mac: number) => {
    if (mac === 255) return undefined;
    let n = nodes.get(mac);
    if (!n) { n = { mac, instance: null, vendorId: null, tokenSeen: false, router: false, maxInfoFramesLowerBound: 1, maxMasterLowerBound: mac <= 127 ? mac : 0, maxMasterWrap: null }; nodes.set(mac, n); }
    return n;
  };
  let tokenHolder = -1, tokenFrames = 0, captureEpoch: number | undefined;
  const previousPfm = new Map<number, number>();
  const lastRequest = new Map<string, Exchange>();
  const pending = new Map<string, Exchange>();
  const exchanges: Exchange[] = [];
  let retries = 0, unsupportedRequests = 0, unmatchedReplies = 0, postponedFrames = 0;
  // Logical endpoints are checked when present on both sides; absence on a local
  // NPDU is expected. Never pair responses solely by invoke ID across devices.
  const reverseMatch = (a: CaptureFrame, b: CaptureFrame) => a.source === b.destination && a.destination === b.source
    && a.invoke === b.invoke && (b.service == null || a.service === b.service)
    && (!a.logicalDestination || !b.logicalSource || address(a.logicalDestination, 0) === address(b.logicalSource, 0))
    && (!a.logicalSource || !b.logicalDestination || address(a.logicalSource, 0) === address(b.logicalDestination, 0));
  for (const f of selected) {
    if (f.captureEpoch !== undefined) {
      if (captureEpoch !== undefined && f.captureEpoch !== captureEpoch) {
        tokenHolder = -1; tokenFrames = 0; previousPfm.clear(); pending.clear(); lastRequest.clear();
      }
      captureEpoch = f.captureEpoch;
    }
    const n = node(f.source);
    if (!n) continue;
    if (f.type === 0) {
      tokenHolder = f.destination; tokenFrames = 0; n.tokenSeen = true;
      const receiver = node(f.destination); if (receiver) receiver.tokenSeen = true;
    }
    if (f.type === 1) {
      n.tokenSeen = true; n.maxMasterLowerBound = Math.max(n.maxMasterLowerBound, f.destination);
      const previous = previousPfm.get(f.source);
      if (previous === 127 && f.destination === 0) n.maxMasterWrap = 127;
      previousPfm.set(f.source, f.destination);
    }
    if ([5, 6].includes(f.type)) {
      node(f.destination);
      if (tokenHolder === f.source) n.maxInfoFramesLowerBound = Math.max(n.maxInfoFramesLowerBound, ++tokenFrames);
      if (f.deviceInstance !== undefined && !routed(f.logicalSource)) { n.instance = f.deviceInstance; n.vendorId = f.vendorId ?? null; }
      if (routed(f.logicalSource)) n.router = true;
      if (routed(f.logicalDestination)) { const dest = node(f.destination); if (dest) dest.router = true; }
    }
    if (f.type === 7) {
      postponedFrames++;
      const e = lastRequest.get(`${f.destination}:${f.source}`);
      if (e && !e.reply) e.postponed = true;
    }
    if (f.time === null || !Number.isFinite(f.time)) continue;
    if (f.kind === 'reply' || f.kind === 'error') {
      const matches = [...pending.entries()].filter(([, e]) => reverseMatch(e.frame, f));
      if (matches.length === 1 && f.time >= matches[0][1].time) { const [key, e] = matches[0]; e.reply = f; pending.delete(key); }
      else unmatchedReplies++;
      continue;
    }
    if (!['request', 'unconfirmed'].includes(f.kind ?? '')) continue;
    // I-Am is generated from Who-Is, not another initiating workload.
    if (f.kind === 'unconfirmed' && f.service === 0) continue;
    const service = serviceOf(f);
    if (!service || f.type === 32 || f.type === 33 || f.segmented || f.malformed || (service === 'who-is' && (f.destination !== 255 || f.logicalDestination?.network !== 65535))) { unsupportedRequests++; continue; }
    const key = JSON.stringify([f.source, f.destination, f.logicalSource, f.logicalDestination, f.invoke]);
    const outstanding = pending.get(key);
    // Same invoke and same property references while still unresolved is a retry;
    // after a terminal response the invoke may legitimately be reused.
    if (f.kind === 'request' && outstanding && outstanding.frame.signature === f.signature && outstanding.frame.service === f.service) {
      outstanding.retries++; retries++; lastRequest.set(`${f.source}:${f.destination}`, outstanding); continue;
    }
    const e: Exchange = { frame: f, time: f.time, postponed: false, retries: 0 };
    exchanges.push(e); lastRequest.set(`${f.source}:${f.destination}`, e);
    if (f.kind === 'request') pending.set(key, e);
  }
  if (!nodes.size || nodes.size > 128) throw new Error('The simulator supports 1–128 stations on one trunk. Select a single capture interface.');
  const devices: MstpTrafficDevice[] = [...nodes.values()].sort((a, b) => a.mac - b.mac).map(n => ({
    id: n.mac, mac: n.mac, name: `${n.router ? 'Router' : 'Device'} MAC ${n.mac}${n.instance === null ? '' : ` · ${n.instance}`}`,
    kind: n.router ? 'router' : 'device', role: n.tokenSeen || options.perspective === 'ip' && n.mac <= 127 || exchanges.some(e => e.frame.source === n.mac) ? 'listener' : 'responder',
    targetMac: 0, targetMode: 'single', pollsPerSecond: 0, maxInfoFrames: Math.min(255, n.maxInfoFramesLowerBound), responseDelayMs: null,
  }));
  const identities = new Map<string, CaptureFrame>();
  for (const f of selected) if (f.deviceInstance !== undefined) identities.set(address(f.logicalSource, f.source), f);
  const groups = new Map<string, Group>();
  for (const e of exchanges) {
    const f = e.frame, service = serviceOf(f)!;
    const sourceExternal = routed(f.logicalSource), targetExternal = service !== 'who-is' && routed(f.logicalDestination);
    // Transit between two remote endpoints is outside this simulator's routing model.
    if (sourceExternal && targetExternal) { unsupportedRequests++; continue; }
    const key = JSON.stringify([f.source, f.destination, f.logicalSource, f.logicalDestination, service, f.signature, f.apduBytes, f.npduBytes]);
    let g = groups.get(key);
    if (!g) { g = { service, sourceId: f.source, targetMac: f.destination, sourceExternal, targetExternal, exchanges: [], signature: f.signature ?? '', postponed: e.postponed }; groups.set(key, g); }
    g.postponed ||= e.postponed;
    g.exchanges.push(e);
  }
  const schedulers = [], workloads: CaptureWorkload[] = [];
  let excludedSingletons = 0;
  for (const g of groups.values()) {
    const es = g.exchanges.sort((a, b) => a.time - b.time);
    if (es.length === 1 && !options.includeSingletons) { excludedSingletons++; continue; }
    const f = es[0].frame;
    const intervals = es.slice(1).map((e, i) => e.time - es[i].time).filter(v => v > 0);
    const successful = es.filter(e => e.reply?.kind === 'reply');
    const responses = successful.map(e => e.reply!.apduBytes!).filter(Number.isFinite);
    const destination = g.service === 'who-is' ? 'Global broadcast' : address(f.logicalDestination, f.destination);
    const name = `${MSTP_SERVICES[g.service].label} ${address(f.logicalSource, f.source)} → ${destination} #${schedulers.length + 1}`;
    const scheduler = createMstpScheduler(schedulers.length, g.sourceId, g.service);
    if (g.sourceExternal) scheduler.externalSourceLabel = address(f.logicalSource, f.source);
    const responseBytes = responses.length ? Math.ceil(mean(responses)) : MSTP_SERVICES[g.service].responseBytes;
    const interval = intervals.length ? Math.min(86400, Math.max(.01, options.intervalStatistic === 'mean' ? mean(intervals) : median(intervals))) : Math.min(86400, Math.max(1, duration));
    Object.assign(scheduler, { name, targetMac: g.targetMac, targetMode: g.service === 'who-is' ? 'all' : g.targetExternal ? 'external' : 'single',
      sourceEndpoint: g.sourceExternal ? 'external' : 'local', replyMode: g.postponed ? 'postponed' : 'immediate',
      intervalSeconds: interval,
      startSeconds: Math.min(86400, options.repeat && es.length > 1 ? (es[0].time - first) % interval : es[0].time - first), runs: es.length === 1 || !options.repeat ? es.length : null,
      requestBytes: f.apduBytes, responseBytes, routedNpduBytes: successful.reduce((n, e) => Math.max(n, e.reply!.npduBytes ?? 2), f.npduBytes ?? 2) });
    if (g.service === 'who-is') {
      const responders = [...identities.values()].filter(i => i.source !== g.sourceId && i.deviceInstance! >= (f.whoIsLow ?? 0) && i.deviceInstance! <= (f.whoIsHigh ?? 4194303) && devices.some(d => d.mac === i.source && d.role !== 'responder'));
      scheduler.whoIsReplyMacs = responders.map(i => i.source);
      if (responders.length) scheduler.responseBytes = Math.ceil(mean(responders.map(i => i.apduBytes ?? 20)));
    }
    if (g.postponed && devices.find(d => d.mac === g.targetMac)?.role === 'responder') { unsupportedRequests += es.length; continue; }
    if (schedulers.length >= 10000) throw new Error('This capture exceeds the 10,000-workload import limit.');
    const source = devices.find(d => d.id === g.sourceId)!;
    source.role = 'poller';
    if (g.sourceExternal) source.kind = 'router';
    if (g.targetExternal) devices.find(d => d.mac === g.targetMac)!.kind = 'router';
    if (options.grouping !== 'detailed') groupCaptureSchedule(scheduler, devices);
    schedulers.push(scheduler);
    workloads.push({ id: scheduler.id, name, signature: g.signature, source: address(f.logicalSource, f.source), destination, service: g.service,
      count: es.length, retries: es.reduce((n, e) => n + e.retries, 0), replies: successful.length, errors: es.filter(e => e.reply?.kind === 'error').length,
      postponed: es.filter(e => e.postponed).length, firstSeconds: es[0].time - first, lastSeconds: es.at(-1)!.time - first,
      meanIntervalSeconds: intervals.length ? mean(intervals) : null, medianIntervalSeconds: intervals.length ? median(intervals) : null,
      minIntervalSeconds: intervals.length ? intervals.reduce((n, v) => Math.min(n, v), Infinity) : null, maxIntervalSeconds: intervals.length ? intervals.reduce((n, v) => Math.max(n, v), 0) : null,
      meanResponseMs: successful.length ? mean(successful.map(e => (e.reply!.time! - e.time) * 1000)) : null,
      requestBytes: f.apduBytes!, responseBytes, responseSizeObserved: responses.length > 0 });
  }
  const warnings = [
    ...captureRecoveryWarnings(decoded),
    'Continuous workloads use the first observed arrival modulo their interval as a phase, so late-capture discovery does not postpone an otherwise repeating workload beyond the simulation sample. The event model samples at most 60 seconds; longer windows project the sampled rate.',
    'Captured transmission frequency is observed served traffic, not application demand before queueing. Generated workloads approximate periodic traffic; they are not a packet replay.',
    'Baud rate, queue depth, application deadline and processing delay are reviewable assumptions. Packet timestamps include wire and token wait; response latency is reference evidence, not processing time.',
    'Max Info Frames values are observed per-token lower bounds. Max Master uses 127 unless a complete wrap establishes a setting; per-node settings may differ. Unseen devices are not inferred from unanswered Poll For Master probes.',
    'Who-Is reply lists include only identities announced by I-Am in this capture that match its instance limits. Routed identities reply through their router. Unknown or unannounced identities are not assumed to answer.',
    'Retries are reported separately and are not generated automatically. Unmatched, error and missing responses are evidence, not reproduced device faults.',
  ];
  if (options.grouping !== 'detailed') warnings.unshift('Workload families combine service, source role and traffic direction. Each detailed schedule keeps its original rate, one-off/finite behavior, endpoint, frame sizes, reply mode and discovery responder list. Queues remain separate per physical station.');
  if (postponedFrames) warnings.push('Reply Postponed exchanges queue responses for the recipient’s token. Reply readiness uses the configured processing/routing assumptions; the capture cannot isolate readiness from token wait.');
  if (unsupportedRequests) warnings.push(`${unsupportedRequests} request frames were excluded (unsupported service or extended frame, segmentation, malformed APDU, non-global Who-Is, or unsupported transit).`);
  if (excludedSingletons) warnings.push(`${excludedSingletons} one-off workload groups were excluded by your selection.`);
  if (selected.some((f, i) => i > 0 && f.time !== null && selected[i - 1].time !== null && f.time < selected[i - 1].time!)) warnings.push('Some timestamps are out of capture order. Frequency statistics are sorted; token evidence follows packet order.');
  const evidence: CaptureEvidence = { filename, sha256, decoder: decoded.decoder, decoderVersion: decoded.version, interfaceId: options.interfaceId,
    durationSeconds: duration, packets: decoded.totalPackets, validFrames: selected.length, invalidPackets: decoded.invalidPackets, unsupportedPackets: decoded.unsupportedPackets,
    timestampMissing: selected.length - timed.length, requests: exchanges.length, retries, unsupportedRequests, unmatchedReplies, postponedFrames,
    nodes: [...nodes.values()], workloads, warnings };
  const config: MstpConfig = { format: 'bacnet-studio-mstp', version: 2, title: filename.replace(/\.(pcapng|pcap|cap)$/i, '').slice(0, 160), capture: evidence,
    input: { protocol: 'mstp', arc156: createArc156Settings(), baudRate: options.baudRate, maxMaster: 127, maxInfoFrames: 1, confirmed: true,
      requestBytes: 16, responseBytes: 32, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1, usageTimeoutMs: 20, replyStartTimeoutMs: 255,
      durationSeconds: Math.max(1, Math.min(86400, duration)), queueDepth: 100, timeoutMs: 3000, timeoutScope: 'reply', devices, schedulers } };
  return { config, evidence };
}
