import type { MstpTrafficDevice } from './mstp-throughput';

/** Each destination is polled individually; "all" never means broadcast. */
export function mstpPollTargets(device: MstpTrafficDevice, devices: MstpTrafficDevice[]): number[] {
  if (device.role !== 'poller') return [];
  return device.targetMode === 'all'
    ? devices.filter(other => other.id !== device.id).map(other => other.mac).sort((a, b) => a - b)
    : [device.targetMac];
}

/** pollsPerSecond is per destination. All destinations share the source's queue and token budget. */
export function mstpOfferedRate(device: MstpTrafficDevice, devices: MstpTrafficDevice[]): number {
  return device.role === 'poller' && !device.offline ? device.pollsPerSecond * mstpPollTargets(device, devices).length : 0;
}
