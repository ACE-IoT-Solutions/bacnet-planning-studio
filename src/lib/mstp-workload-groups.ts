import { MSTP_SERVICES, type MstpScheduler } from './mstp-schedulers';
import type { MstpTrafficDevice } from './mstp-throughput';

export interface MstpWorkloadGroup { key: string; name: string; grouped: boolean; members: MstpScheduler[] }

export function groupCaptureSchedule(s: MstpScheduler, devices: MstpTrafficDevice[]) {
  const origin = s.sourceEndpoint === 'external' ? 'external sources via routers'
    : devices.find(d => d.id === s.sourceId)?.kind === 'router' ? 'local routers' : 'trunk devices';
  const destination = s.service === 'who-is' ? 'global discovery' : s.targetMode === 'external' ? 'externally routed' : 'trunk devices';
  const service = MSTP_SERVICES[s.service].label;
  s.captureGroup = `${service} · ${origin} → ${destination}`;
}

/** Group the controls, retaining each schedule's timing, routing and frame sizes
 * in the simulator. Grouping never merges physical source queues or Who-Is scopes. */
export function mstpWorkloadGroups(schedulers: MstpScheduler[]): MstpWorkloadGroup[] {
  const groups = new Map<string, MstpWorkloadGroup>();
  for (const s of schedulers) {
    const key = s.captureGroup ? `capture:${s.captureGroup}` : `scheduler:${s.id}`;
    let group = groups.get(key);
    if (!group) { group = { key, name: s.captureGroup || s.name, grouped: Boolean(s.captureGroup), members: [] }; groups.set(key, group); }
    group.members.push(s);
  }
  return [...groups.values()];
}

export function mstpWorkloadSummary(group: MstpWorkloadGroup, devices: MstpTrafficDevice[], seconds: number) {
  let requests = 0;
  for (const s of group.members) {
    if (!s.enabled || s.startSeconds >= seconds) continue;
    const targets = s.service !== 'who-is' && s.targetMode === 'all' ? devices.filter(d => d.id !== s.sourceId).length : 1;
    const available = (seconds - s.startSeconds) * targets / s.intervalSeconds;
    // Half-open arrival interval; normalize floating-point exact boundaries.
    requests += Math.min(s.runs === null ? Infinity : s.runs * targets, Math.ceil(available - 1e-9));
  }
  const range = (field: 'requestBytes' | 'responseBytes') => {
    const values = group.members.map(s => s[field]);
    const min = values.reduce((n, v) => Math.min(n, v), Infinity), max = values.reduce((n, v) => Math.max(n, v), 0);
    return min === max ? String(min) : `${min}–${max}`;
  };
  return { requests, requestsPerSecond: requests / seconds,
    sources: new Set(group.members.map(s => s.sourceId)).size,
    destinations: new Set(group.members.map(s => s.service === 'who-is' ? 'broadcast' : s.targetMode === 'all' ? 'all' : s.targetMac)).size,
    enabled: group.members.filter(s => s.enabled).length, requestBytes: range('requestBytes'), responseBytes: range('responseBytes') };
}
