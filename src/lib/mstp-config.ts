import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import type { MstpScheduler } from './mstp-schedulers';
import { validateDeviceProfiles, type DeviceTimingProfile } from './device-timing';
import type { CaptureEvidence } from './mstp-capture';
import { createArc156Settings, type Arc156Settings } from './serial-timing';

export interface MstpConfig {
  format: 'bacnet-studio-mstp';
  version: 2;
  title: string;
  capture?: CaptureEvidence;
  input: MstpThroughputInput & { schedulers: MstpScheduler[] };
}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a configuration object.');
  return value as Record<string, unknown>;
};
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Configuration contains an invalid number.');
  return value;
}
function text(value: unknown, max = 256): string {
  if (typeof value !== 'string' || value.length > max) throw new Error('Configuration contains an invalid name.');
  return value;
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  if (!values.includes(value as T)) throw new Error('Configuration contains an unsupported option.');
  return value as T;
}
function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Configuration contains an invalid switch value.');
  return value;
}
function id(value: unknown): number {
  const n = number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Configuration IDs must be nonnegative integers.');
  return n;
}
function parseProfiles(raw: unknown): DeviceTimingProfile[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 1000) throw new Error('Choose at most 1,000 device profiles.');
  return raw.map(value => {
    const p = object(value);
    if (!Array.isArray(p.protocols) || !Array.isArray(p.records)) throw new Error('Invalid timing profile.');
    return { id: text(p.id), vendor: text(p.vendor), model: text(p.model), source: text(p.source, 2000), notes: text(p.notes, 4000),
      protocols: p.protocols.map(v => choice(v, ['mstp', 'arc156'] as const)), records: p.records.map(value => {
        const r = object(value);
        if (!Array.isArray(r.samplesMs) || r.samplesMs.length > 10000) throw new Error('Timing records accept at most 10,000 samples.');
        return { id: text(r.id), service: choice(r.service, ['read-property', 'read-property-multiple', 'who-is', 'write-property'] as const),
          protocol: choice(r.protocol, ['mstp', 'arc156'] as const), evidence: choice(r.evidence, ['specified', 'observed', 'estimate'] as const),
          basis: choice(r.basis, ['processing', 'packet-timestamps', 'transaction', 'protocol-limit'] as const), valueMs: r.valueMs === null ? null : number(r.valueMs), samplesMs: r.samplesMs.map(number),
          source: text(r.source, 2000), notes: text(r.notes, 4000), firmware: text(r.firmware), sampleDate: text(r.sampleDate) };
      }) };
  });
}
function parseArc156(raw: unknown): Arc156Settings {
  if (raw === undefined) return createArc156Settings();
  const a = object(raw);
  if (!Array.isArray(a.reconfigurations) || a.reconfigurations.length > 1000) throw new Error('Invalid reconfiguration schedule.');
  return { turnaroundMs: number(a.turnaroundMs), linkTimeoutMs: number(a.linkTimeoutMs), unresponsiveEvery: number(a.unresponsiveEvery),
    reconfigurations: a.reconfigurations.map(raw => { const e = object(raw); return { id: id(e.id), startSeconds: number(e.startSeconds), durationSeconds: number(e.durationSeconds), reason: text(e.reason) }; }) };
}
function parseCaptureEvidence(raw: unknown): CaptureEvidence | undefined {
  if (raw === undefined) return undefined;
  const c = object(raw);
  const count = (v: unknown) => { const n = number(v); if (n < 0 || n > 1e12) throw new Error('Invalid capture statistic.'); return n; };
  const nullable = (v: unknown) => v === null ? null : count(v);
  if (!Array.isArray(c.nodes) || c.nodes.length > 128 || !Array.isArray(c.workloads) || c.workloads.length > 10000 || !Array.isArray(c.warnings) || c.warnings.length > 100) throw new Error('Invalid capture evidence.');
  return { perspective: c.perspective === undefined ? undefined : choice(c.perspective, ['mstp', 'ip'] as const),
    network: c.network === undefined ? undefined : (() => { const n = count(c.network); if (!Number.isInteger(n) || n < 1 || n > 65534) throw new Error('Invalid capture network number.'); return n; })(),
    routerEndpoint: c.routerEndpoint === undefined ? undefined : text(c.routerEndpoint), routerMac: c.routerMac === undefined ? undefined : count(c.routerMac),
    filename: text(c.filename), sha256: text(c.sha256, 64), decoder: text(c.decoder), decoderVersion: text(c.decoderVersion),
    interfaceId: id(c.interfaceId), durationSeconds: count(c.durationSeconds), packets: count(c.packets), validFrames: count(c.validFrames),
    invalidPackets: count(c.invalidPackets), unsupportedPackets: count(c.unsupportedPackets), timestampMissing: count(c.timestampMissing),
    requests: count(c.requests), retries: count(c.retries), unsupportedRequests: count(c.unsupportedRequests), unmatchedReplies: count(c.unmatchedReplies), postponedFrames: count(c.postponedFrames),
    warnings: c.warnings.map(v => text(v, 4000)), nodes: c.nodes.map(raw => { const n = object(raw); return {
      mac: count(n.mac), instance: nullable(n.instance), vendorId: nullable(n.vendorId), tokenSeen: boolean(n.tokenSeen), router: boolean(n.router),
      maxInfoFramesLowerBound: count(n.maxInfoFramesLowerBound), maxMasterLowerBound: count(n.maxMasterLowerBound), maxMasterWrap: nullable(n.maxMasterWrap) };
    }), workloads: c.workloads.map(raw => { const w = object(raw); return {
      id: id(w.id), name: text(w.name), signature: text(w.signature, 8192), source: text(w.source), destination: text(w.destination),
      service: choice(w.service, ['read-property', 'read-property-multiple', 'write-property', 'who-is'] as const), count: count(w.count), retries: count(w.retries), replies: count(w.replies), errors: count(w.errors), postponed: count(w.postponed),
      firstSeconds: count(w.firstSeconds), lastSeconds: count(w.lastSeconds), meanIntervalSeconds: nullable(w.meanIntervalSeconds), medianIntervalSeconds: nullable(w.medianIntervalSeconds),
      minIntervalSeconds: nullable(w.minIntervalSeconds), maxIntervalSeconds: nullable(w.maxIntervalSeconds), meanResponseMs: nullable(w.meanResponseMs),
      requestBytes: count(w.requestBytes), responseBytes: count(w.responseBytes), responseSizeObserved: boolean(w.responseSizeObserved) };
    }) };
}
/** Build an allowlisted object, then validate protocol constraints before replacing live state. */
export function parseMstpConfig(raw: unknown, options: { draft?: boolean } = {}): MstpConfig {
  const file = object(raw);
  if (file.format !== 'bacnet-studio-mstp' || ![1, 2].includes(file.version as number)) throw new Error('Choose a BACnet Studio serial-trunk configuration (version 1 or 2).');
  const source = object(file.input);
  if (!Array.isArray(source.devices) || source.devices.length < (options.draft ? 0 : 1) || source.devices.length > 128 || !Array.isArray(source.schedulers)) throw new Error('The configuration needs 1–128 stations and a scheduler list.');
  const devices = source.devices.map(raw => {
    const d = object(raw);
    return { id: id(d.id), name: text(d.name), mac: number(d.mac), kind: choice(d.kind ?? 'device', ['device', 'router'] as const),
      role: choice(d.role, ['poller', 'listener', 'responder'] as const), offline: d.offline === undefined ? false : boolean(d.offline), targetMac: number(d.targetMac),
      backoffMode: choice(d.backoffMode ?? 'none', ['none', 'fixed'] as const), backoffSeconds: number(d.backoffSeconds ?? 30),
      backoffFailureThreshold: number(d.backoffFailureThreshold ?? 1),
      targetMode: choice(d.targetMode ?? 'single', ['single', 'all'] as const), pollsPerSecond: number(d.pollsPerSecond),
      maxInfoFrames: d.maxInfoFrames === null ? null : number(d.maxInfoFrames),
      profileId: d.profileId === undefined ? undefined : text(d.profileId), timingRecordId: d.timingRecordId === undefined ? undefined : text(d.timingRecordId),
      timingStatistic: d.timingStatistic === undefined ? undefined : choice(d.timingStatistic, ['reported', 'minimum', 'maximum', 'mean', 'median'] as const),
      responseDelayMs: d.responseDelayMs === undefined || d.responseDelayMs === null ? null : number(d.responseDelayMs) };
  });
  if (new Set(devices.map(d => d.id)).size !== devices.length) throw new Error('Device IDs must be unique.');
  const schedulers = source.schedulers.map(raw => {
    const s = object(raw);
    return { id: id(s.id), name: text(s.name), captureGroup: s.captureGroup === undefined ? undefined : text(s.captureGroup), enabled: boolean(s.enabled), sourceId: number(s.sourceId),
      whoIsReplyMacs: s.whoIsReplyMacs === undefined ? undefined : (() => { if (!Array.isArray(s.whoIsReplyMacs) || s.whoIsReplyMacs.length > 1000) throw new Error('Invalid discovery responder list.'); return s.whoIsReplyMacs.map(number); })(),
      replyMode: choice(s.replyMode ?? 'immediate', ['immediate', 'postponed'] as const),
      sourceEndpoint: choice(s.sourceEndpoint ?? 'local', ['local', 'external'] as const),
      externalSourceLabel: s.externalSourceLabel === undefined ? undefined : text(s.externalSourceLabel),
      service: choice(s.service, ['read-property', 'read-property-multiple', 'write-property', 'who-is'] as const),
      targetMode: choice(s.targetMode, ['single', 'all', 'external'] as const), targetMac: number(s.targetMac),
      intervalSeconds: number(s.intervalSeconds), startSeconds: number(s.startSeconds), runs: s.runs === null ? null : number(s.runs),
      requestBytes: number(s.requestBytes), responseBytes: number(s.responseBytes),
      routedNpduBytes: number(s.routedNpduBytes ?? 12), externalReplyDelayMs: number(s.externalReplyDelayMs ?? 10) };
  });
  const deviceProfiles = parseProfiles(source.deviceProfiles);
  if (deviceProfiles && !options.draft) { const errors = validateDeviceProfiles(deviceProfiles); if (errors.length) throw new Error(errors.join(' ')); }
  const input = { protocol: choice(source.protocol ?? 'mstp', ['mstp', 'arc156'] as const), arc156: parseArc156(source.arc156), deviceProfiles,
    replyStartTimeoutMs: number(source.replyStartTimeoutMs ?? 255), baudRate: number(source.baudRate), maxMaster: number(source.maxMaster), maxInfoFrames: number(source.maxInfoFrames),
    confirmed: boolean(source.confirmed), requestBytes: number(source.requestBytes), responseBytes: number(source.responseBytes),
    npduBytes: number(source.npduBytes), replyDelayMs: number(source.replyDelayMs), tokenUseDelayMs: number(source.tokenUseDelayMs),
    usageTimeoutMs: number(source.usageTimeoutMs), durationSeconds: number(source.durationSeconds), queueDepth: number(source.queueDepth ?? 100),
    timeoutMs: number(source.timeoutMs ?? 3000), timeoutScope: choice(source.timeoutScope ?? 'transaction', ['transaction', 'reply'] as const),
    retryCount: number(source.retryCount ?? 0), maxOutstanding: number(source.maxOutstanding ?? 0), devices, schedulers };
  const capture = parseCaptureEvidence(file.capture);
  // Older capture imports kept client identity only in their evidence. Recover
  // it without asking users to ingest again; explicit edits (including blank) win.
  const capturedSources = new Map(capture?.workloads.map(w => [w.id, w.source]));
  for (const s of schedulers) {
    const captured = capturedSources.get(s.id);
    if (s.sourceEndpoint === 'external' && s.externalSourceLabel === undefined && captured && !/^MAC \d+$/.test(captured)) s.externalSourceLabel = captured;
  }
  if (!options.draft) { const result = calculateMstpThroughput(input); if (!result.valid) throw new Error(result.errors.join(' ')); }
  return { format: 'bacnet-studio-mstp', version: 2, title: text(file.title, 160), capture, input };
}
export function mstpFilename(title: string) {
  return title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80) || 'mstp-simulation';
}
