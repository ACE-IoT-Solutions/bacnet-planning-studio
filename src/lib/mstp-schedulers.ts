import type { MstpThroughputInput } from './mstp-throughput';
import { mstpOfferedRate, mstpPollTargets } from './mstp-traffic';

export type MstpService = 'read-property' | 'read-property-multiple' | 'who-is';
export interface MstpScheduler {
  id: number;
  name: string;
  enabled: boolean;
  sourceId: number;
  sourceEndpoint?: 'local' | 'external';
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
}
export const MSTP_SERVICES = {
  'read-property': { label: 'ReadProperty', requestBytes: 16, responseBytes: 32 },
  'read-property-multiple': { label: 'ReadPropertyMultiple', requestBytes: 32, responseBytes: 128 },
  'who-is': { label: 'Global Who-Is', requestBytes: 2, responseBytes: 20 }
} as const;
export function createMstpScheduler(id: number, sourceId: number, service: MstpService = 'read-property'): MstpScheduler {
  return { id, name: MSTP_SERVICES[service].label, enabled: true, sourceId, service, targetMode: 'all', targetMac: 1,
    intervalSeconds: service === 'who-is' ? 30 : 1, startSeconds: 0, runs: null,
    requestBytes: MSTP_SERVICES[service].requestBytes, responseBytes: MSTP_SERVICES[service].responseBytes,
    sourceEndpoint: 'local', routedNpduBytes: 12, externalReplyDelayMs: 10 };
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
  routingRouterId?: number;
  externalReplyDelayMs?: number;
}
export function mstpStreams(input: MstpThroughputInput): MstpStream[] {
  if (input.schedulers !== undefined) return input.schedulers.filter(s => s.enabled).map(s => {
    const targets = s.service === 'who-is' ? [255] : s.targetMode === 'all'
      ? input.devices.filter(d => d.id !== s.sourceId).map(d => d.mac).sort((a, b) => a - b) : [s.targetMac];
    return { id: String(s.id), name: s.name, sourceId: s.sourceId, service: s.service, targets,
      intervalMs: s.intervalSeconds * 1000 / Math.max(1, targets.length), startMs: s.startSeconds * 1000,
      count: s.runs === null ? Infinity : s.runs * targets.length,
      confirmed: s.service !== 'who-is', requestBytes: s.requestBytes, responseBytes: s.responseBytes,
      npduBytes: Math.max(input.npduBytes, s.service === 'who-is' ? 6 : 2,
        s.sourceEndpoint === 'external' || s.targetMode === 'external' ? s.routedNpduBytes ?? 12 : 2),
      sourceExternal: s.sourceEndpoint === 'external', destinationExternal: s.service !== 'who-is' && s.targetMode === 'external',
      routingRouterId: s.targetMode === 'external' ? input.devices.find(d => d.mac === s.targetMac)?.id : s.sourceId,
      externalReplyDelayMs: s.targetMode === 'external' ? s.externalReplyDelayMs ?? 10 : 0 };
  });
  const active = input.devices.filter(d => d.role === 'poller' && d.pollsPerSecond > 0);
  return active.map((d, index) => {
    const intervalMs = 1000 / mstpOfferedRate(d, input.devices);
    return { id: `legacy-${d.id}`, name: d.name, sourceId: d.id, service: 'custom', targets: mstpPollTargets(d, input.devices),
      intervalMs, startMs: (index + .5) / active.length * intervalMs, count: Infinity,
      confirmed: input.confirmed, requestBytes: input.requestBytes, responseBytes: input.responseBytes, npduBytes: input.npduBytes };
  });
}
export function mstpServiceTiming(input: MstpThroughputInput, stream: Pick<MstpStream, 'requestBytes' | 'responseBytes' | 'npduBytes' | 'confirmed' | 'externalReplyDelayMs'>) {
  const frame = (bytes: number) => (bytes + stream.npduBytes + 10) * 10000 / input.baudRate;
  const requestMs = frame(stream.requestBytes);
  const responseMs = stream.confirmed ? frame(stream.responseBytes) : 0;
  const replyDelayMs = stream.confirmed ? Math.max(40000 / input.baudRate, input.replyDelayMs + (stream.externalReplyDelayMs ?? 0)) : 0;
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
    source.time += rate * (mstpServiceTiming(input, stream).exchangeCompletionMs + 40000 / input.baudRate);
    stream.targets.forEach(mac => source.targets.add(mac));
    if (stream.service === 'who-is') for (const device of input.devices) {
      if (device.id === stream.sourceId || device.role === 'responder') continue;
      const target = loads.get(device.id)!;
      target.rate += rate;
      target.time += rate * ((stream.responseBytes + stream.npduBytes + 10) * 10000 / input.baudRate + 40000 / input.baudRate);
      target.targets.add(255);
    }
  }
  return { loads, scheduledRate };
}
