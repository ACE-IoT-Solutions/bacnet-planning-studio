import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import type { MstpScheduler } from './mstp-schedulers';

export interface MstpConfig {
  format: 'bacnet-studio-mstp';
  version: 1;
  title: string;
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
/** Build an allowlisted object, then validate protocol constraints before replacing live state. */
export function parseMstpConfig(raw: unknown): MstpConfig {
  const file = object(raw);
  if (file.format !== 'bacnet-studio-mstp' || file.version !== 1) throw new Error('Choose a BACnet Studio MS/TP configuration (version 1).');
  const source = object(file.input);
  if (!Array.isArray(source.devices) || source.devices.length < 1 || source.devices.length > 128 || !Array.isArray(source.schedulers)) throw new Error('The configuration needs 1–128 stations and a scheduler list.');
  const devices = source.devices.map(raw => {
    const d = object(raw);
    return { id: id(d.id), name: text(d.name), mac: number(d.mac), kind: choice(d.kind ?? 'device', ['device', 'router'] as const),
      role: choice(d.role, ['poller', 'listener', 'responder'] as const), targetMac: number(d.targetMac),
      targetMode: choice(d.targetMode ?? 'single', ['single', 'all'] as const), pollsPerSecond: number(d.pollsPerSecond),
      maxInfoFrames: d.maxInfoFrames === null ? null : number(d.maxInfoFrames) };
  });
  if (new Set(devices.map(d => d.id)).size !== devices.length) throw new Error('Device IDs must be unique.');
  const schedulers = source.schedulers.map(raw => {
    const s = object(raw);
    return { id: id(s.id), name: text(s.name), enabled: boolean(s.enabled), sourceId: number(s.sourceId),
      sourceEndpoint: choice(s.sourceEndpoint ?? 'local', ['local', 'external'] as const),
      service: choice(s.service, ['read-property', 'read-property-multiple', 'who-is'] as const),
      targetMode: choice(s.targetMode, ['single', 'all', 'external'] as const), targetMac: number(s.targetMac),
      intervalSeconds: number(s.intervalSeconds), startSeconds: number(s.startSeconds), runs: s.runs === null ? null : number(s.runs),
      requestBytes: number(s.requestBytes), responseBytes: number(s.responseBytes),
      routedNpduBytes: number(s.routedNpduBytes ?? 12), externalReplyDelayMs: number(s.externalReplyDelayMs ?? 10) };
  });
  const input = { baudRate: number(source.baudRate), maxMaster: number(source.maxMaster), maxInfoFrames: number(source.maxInfoFrames),
    confirmed: boolean(source.confirmed), requestBytes: number(source.requestBytes), responseBytes: number(source.responseBytes),
    npduBytes: number(source.npduBytes), replyDelayMs: number(source.replyDelayMs), tokenUseDelayMs: number(source.tokenUseDelayMs),
    usageTimeoutMs: number(source.usageTimeoutMs), durationSeconds: number(source.durationSeconds), queueDepth: number(source.queueDepth ?? 100),
    timeoutMs: number(source.timeoutMs ?? 3000), timeoutScope: choice(source.timeoutScope ?? 'transaction', ['transaction', 'reply'] as const), devices, schedulers };
  const result = calculateMstpThroughput(input);
  if (!result.valid) throw new Error(result.errors.join(' '));
  return { format: 'bacnet-studio-mstp', version: 1, title: text(file.title, 160), input };
}
export function mstpFilename(title: string) {
  return title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80) || 'mstp-simulation';
}
