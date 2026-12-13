export interface ReconfigurationEvent { id: number; startSeconds: number; durationSeconds: number; reason: string }
export interface Arc156Settings { turnaroundMs: number; linkTimeoutMs: number; unresponsiveEvery: number; reconfigurations: ReconfigurationEvent[] }
export const createArc156Settings = (): Arc156Settings => ({ turnaroundMs: .2, linkTimeoutMs: 1.2416, unresponsiveEvery: 0, reconfigurations: [] });
export type StandardTimingPreset = 'minimum' | 'maximum' | 'midpoint';
/** BACnet MS/TP link bounds, not vendor processing statistics. Reply timeout
 * waits for the beginning of a reply; application deadlines are separate. */
export function mstpStandardTiming(preset: StandardTimingPreset) {
  const f = preset === 'minimum' ? 0 : preset === 'maximum' ? 1 : .5;
  return { replyDelayMs: 250 * f, tokenUseDelayMs: 15 * f, usageTimeoutMs: 20 + 80 * f, replyStartTimeoutMs: 255 + 45 * f };
}
/** Generic ARCNET 878.1 level-0 timing scaled from 2.5 Mb/s to 156.25 kb/s.
 * These are an explicit planning approximation, not an ALC implementation guarantee. */
export function arc156StandardTiming(preset: StandardTimingPreset) {
  const f = preset === 'minimum' ? 0 : preset === 'maximum' ? 1 : .5;
  return { turnaroundMs: (.012 + .0016 * f) * 16, linkTimeoutMs: (.0746 + .003 * f) * 16 };
}
export function reconfigurationWindows(events: ReconfigurationEvent[]) {
  const merged: { start: number; end: number }[] = [];
  for (const e of [...events].sort((a, b) => a.startSeconds - b.startSeconds)) {
    const start = e.startSeconds * 1000, end = start + e.durationSeconds * 1000;
    const last = merged.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  return merged;
}
export function arc156PacketMs(apdu: number, npdu: number) {
  // Six-symbol delimiter, 11-bit ISUs, 9 fixed ISUs (extended length included).
  return (6 + (apdu + npdu + 9) * 11) * 1000 / 156250;
}
export function arc156UnicastOverheadMs(settings: Arc156Settings) {
  return (39 + 17 + 17 + 9) * 1000 / 156250 + 3 * settings.turnaroundMs;
}
