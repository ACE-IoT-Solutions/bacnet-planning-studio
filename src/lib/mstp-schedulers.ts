import type { MstpThroughputInput } from './mstp-throughput';
import { mstpOfferedRate, mstpPollTargets } from './mstp-traffic';
import { responseTiming } from './device-timing';
import { arc156PacketMs, arc156UnicastOverheadMs } from './serial-timing';

export type MstpService = 'read-property' | 'read-property-multiple' | 'write-property' | 'who-is';
export interface MstpScheduler {
  id: number;
  name: string;
  /** Imported workload family; individual schedules retain their own queues and timings. */
  captureGroup?: string;
  enabled: boolean;
  sourceId: number;
  sourceEndpoint?: 'local' | 'external';
  /** Identity of the external client, independent of the physical ingress router. */
  externalSourceLabel?: string;
  service: MstpService;
  targetMode: 'single' | 'all' | 'external';
  targetMac: number;
  intervalSeconds: number;
  startSeconds: number;
  /** null repeats until the sample ends; a run visits every selected target once. */
  runs: number | null;
  requestBytes: number;
  responseBytes: number;
  /** Estimated routed NPCI size; configurable because addresses/transports vary. */
  routedNpduBytes?: number;
  externalReplyDelayMs?: number;
  /** Reply Postponed: application reply is queued at the recipient for its token. */
  /** Explicit discovery responders; duplicates represent separate routed identities. Undefined asks all other managers. */
  whoIsReplyMacs?: number[];
  replyMode?: 'immediate' | 'postponed';
}
export const MSTP_SERVICES = {
  'read-property': { label: 'ReadProperty', requestBytes: 16, responseBytes: 32 },
  'read-property-multiple': { label: 'ReadPropertyMultiple', requestBytes: 32, responseBytes: 128 },
  'write-property': { label: 'WriteProperty', requestBytes: 24, responseBytes: 3 },
  'who-is': { label: 'Global Who-Is', requestBytes: 2, responseBytes: 20 }
} as const;
export function createMstpScheduler(id: number, sourceId: number, service: MstpService = 'read-property'): MstpScheduler {
  return { id, name: MSTP_SERVICES[service].label, enabled: true, sourceId, service, targetMode: 'all', targetMac: 1,
    intervalSeconds: service === 'who-is' ? 30 : 1, startSeconds: 0, runs: null,
    requestBytes: MSTP_SERVICES[service].requestBytes, responseBytes: MSTP_SERVICES[service].responseBytes,
    sourceEndpoint: 'local', replyMode: 'immediate', routedNpduBytes: 12, externalReplyDelayMs: 10 };
}
export interface MstpStream {
  id: string;
  name: string;
  sourceId: number;
  service: MstpService | 'custom';
  targets: number[];
  intervalMs: number;
  startMs: number;
  count: number;
  confirmed: boolean;
  requestBytes: number;
  responseBytes: number;
  npduBytes: number;
  sourceExternal?: boolean;
  destinationExternal?: boolean;
  /** Explicit discovery responders; duplicates represent separate routed identities. Undefined asks all other managers. */
  whoIsReplyMacs?: number[];
  replyMode?: 'immediate' | 'postponed';
  routingRouterId?: number;
  externalReplyDelayMs?: number;
}
export function mstpStreams(input: MstpThroughputInput): MstpStream[] {
  if (input.schedulers !== undefined) return input.schedulers.filter(s => s.enabled && !input.devices.find(d => d.id === s.sourceId)?.offline).map(s => {
    const targets = s.service === 'who-is' ? [input.protocol === 'arc156' ? 0 : 255] : s.targetMode === 'all'
      ? input.devices.filter(d => d.id !== s.sourceId).map(d => d.mac).sort((a, b) => a - b) : [s.targetMac];
    return { id: String(s.id), name: s.name, sourceId: s.sourceId, service: s.service, targets,
      intervalMs: s.intervalSeconds * 1000 / Math.max(1, targets.length), startMs: s.startSeconds * 1000,
      count: s.runs === null ? Infinity : s.runs * targets.length,
      confirmed: s.service !== 'who-is', requestBytes: s.requestBytes, responseBytes: s.responseBytes,
      npduBytes: Math.max(input.npduBytes, s.service === 'who-is' ? 6 : 2,
        s.sourceEndpoint === 'external' || s.targetMode === 'external' ? s.routedNpduBytes ?? 12 : 2),
      whoIsReplyMacs: s.whoIsReplyMacs, replyMode: s.replyMode ?? 'immediate', sourceExternal: s.sourceEndpoint === 'external', destinationExternal: s.service !== 'who-is' && s.targetMode === 'external',
      routingRouterId: s.targetMode === 'external' ? input.devices.find(d => d.mac === s.targetMac)?.id : s.sourceId,
      externalReplyDelayMs: s.targetMode === 'external' ? s.externalReplyDelayMs ?? 10 : 0 };
  });
  const active = input.devices.filter(d => !d.offline && d.role === 'poller' && d.pollsPerSecond > 0);
  return active.map((d, index) => {
    const intervalMs = 1000 / mstpOfferedRate(d, input.devices);
    return { id: `legacy-${d.id}`, name: d.name, sourceId: d.id, service: 'custom', targets: mstpPollTargets(d, input.devices),
      intervalMs, startMs: (index + .5) / active.length * intervalMs, count: Infinity,
      confirmed: input.confirmed, requestBytes: input.requestBytes, responseBytes: input.responseBytes, npduBytes: input.npduBytes };
  });
}
export function mstpServiceTiming(input: MstpThroughputInput, stream: Pick<MstpStream, 'requestBytes' | 'responseBytes' | 'npduBytes' | 'confirmed' | 'externalReplyDelayMs'> & { service?: string }, targetMac?: number) {
  const arc = input.protocol === 'arc156';
  const frame = (bytes: number) => arc ? arc156PacketMs(bytes, stream.npduBytes) : (bytes + stream.npduBytes + 10) * 10000 / input.baudRate;
  const requestMs = frame(stream.requestBytes);
  const responseMs = stream.confirmed ? frame(stream.responseBytes) : 0;
  const processing = responseTiming(input, input.devices.find(d => d.mac === targetMac), stream.service ?? 'read-property').delayMs;
  const replyDelayMs = stream.confirmed ? Math.max(arc ? 0 : 40000 / input.baudRate, processing + (stream.externalReplyDelayMs ?? 0)) : 0;
  return { requestMs, responseMs, replyDelayMs, exchangeCompletionMs: requestMs + replyDelayMs + responseMs };
}

/** Unconstrained average offered load over the requested estimate window, including discovery fan-out. */
export function mstpSchedulerLoads(input: MstpThroughputInput) {
  const loads = new Map(input.devices.map(d => [d.id, { rate: 0, time: 0, targets: new Set<number>() }]));
  let scheduledRate = 0;
  for (const stream of mstpStreams(input)) {
    const horizon = input.durationSeconds * 1000;
    const count = stream.startMs >= horizon ? 0 : Math.min(stream.count, (horizon - stream.startMs) / stream.intervalMs);
    const rate = count / input.durationSeconds;
    scheduledRate += rate;
    const source = loads.get(stream.sourceId)!;
    source.rate += rate;
    const targetTimes = stream.targets.map(mac => mstpServiceTiming(input, stream, mac));
    source.time += rate * (input.protocol === 'arc156' ? targetTimes[0]!.requestMs + (stream.confirmed ? arc156UnicastOverheadMs(input.arc156!) : input.arc156!.turnaroundMs) : (stream.replyMode === 'postponed' ? targetTimes[0]!.requestMs + Math.max(40000 / input.baudRate, input.replyDelayMs) + 80000 / input.baudRate : targetTimes.reduce((s, t) => s + t.exchangeCompletionMs, 0) / targetTimes.length) + 40000 / input.baudRate);
    stream.targets.forEach(mac => source.targets.add(mac));
    if ((input.protocol === 'arc156' || stream.replyMode === 'postponed') && stream.confirmed) for (const mac of stream.targets) {
      const device = input.devices.find(d => d.mac === mac)!;
      if (device.offline) continue;
      const target = loads.get(device.id)!;
      target.rate += rate / stream.targets.length;
      target.time += rate / stream.targets.length * (input.protocol === 'arc156' ? arc156PacketMs(stream.responseBytes, stream.npduBytes) + arc156UnicastOverheadMs(input.arc156!) : (stream.responseBytes + stream.npduBytes + 10) * 10000 / input.baudRate + 40000 / input.baudRate);
      target.targets.add(input.devices.find(d => d.id === stream.sourceId)!.mac);
    }
    if (stream.service === 'who-is') for (const device of input.devices) {
      if (device.offline || device.id === stream.sourceId || device.role === 'responder') continue;
      const multiplier = stream.whoIsReplyMacs === undefined ? 1 : stream.whoIsReplyMacs.filter(mac => mac === device.mac).length;
      if (!multiplier) continue;
      const target = loads.get(device.id)!;
      target.rate += rate * multiplier;
      target.time += rate * multiplier * (input.protocol === 'arc156' ? arc156PacketMs(stream.responseBytes, stream.npduBytes) + input.arc156!.turnaroundMs : (stream.responseBytes + stream.npduBytes + 10) * 10000 / input.baudRate + 40000 / input.baudRate);
      target.targets.add(255);
    }
  }
  return { loads, scheduledRate };
}
