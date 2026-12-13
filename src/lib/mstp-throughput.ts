import { mstpMacGaps } from './mstp-simulator';
import { simulateMstpQueue } from './mstp-queue';
import { mstpOfferedRate, mstpPollTargets } from './mstp-traffic';
import { MSTP_SERVICES, mstpSchedulerLoads, type MstpScheduler } from './mstp-schedulers';

export type MstpDeviceRole = 'poller' | 'listener' | 'responder';
export interface MstpTrafficDevice {
  id: number;
  name: string;
  mac: number;
  role: MstpDeviceRole;
  kind?: 'device' | 'router';
  targetMac: number;
  /** Defaults to a single target. "all" sends individual requests to every other device. */
  targetMode?: 'single' | 'all';
  /** Initiated requests per second per target. */
  pollsPerSecond: number;
  /** null uses the trunk default. */
  maxInfoFrames: number | null;
}
export interface MstpThroughputInput {
  baudRate: number;
  maxMaster: number;
  maxInfoFrames: number;
  confirmed: boolean;
  requestBytes: number;
  responseBytes: number;
  npduBytes: number;
  replyDelayMs: number;
  tokenUseDelayMs: number;
  usageTimeoutMs: number;
  durationSeconds: number;
  /** Maximum waiting requests per poller; excludes the in-flight request. */
  queueDepth?: number;
  timeoutMs?: number;
  timeoutScope?: 'transaction' | 'reply';
  devices: MstpTrafficDevice[];
  /** When present, schedulers replace the legacy per-device polling fields. */
  schedulers?: MstpScheduler[];
}

const inRange = (value: number, min: number, max: number, integer = false) =>
  Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));

/** Steady-state fluid approximation, not a packet-level protocol implementation.
 * R = ring overhead + sum(min(offered_i * R, Max_Info_Frames_i) * exchange time).
 * Replies occur within the initiator's token visit and do not consume the
 * responder's Max_Info_Frames. Maintenance uses the primer's Npoll=50 model.
 */
export function calculateMstpThroughput(input: MstpThroughputInput) {
  const errors: string[] = [];
  const check = (valid: boolean, message: string) => { if (!valid) errors.push(message); };
  check([9600, 19200, 38400, 57600, 76800, 115200].includes(input.baudRate), 'Choose a supported baud rate.');
  check(inRange(input.maxMaster, 0, 127, true), 'Max Master must be an integer from 0 to 127.');
  check(inRange(input.maxInfoFrames, 1, 255, true), 'Max Info Frames must be an integer from 1 to 255.');
  check(inRange(input.npduBytes, 2, 50, true), 'NPDU header must be 2–50 bytes.');
  check(inRange(input.requestBytes, 1, 501 - input.npduBytes, true), 'Request APDU plus NPDU header must fit within 501 bytes.');
  if (input.confirmed) {
    check(inRange(input.responseBytes, 1, 501 - input.npduBytes, true), 'Response APDU plus NPDU header must fit within 501 bytes.');
    check(inRange(input.replyDelayMs, 0, 250), 'Reply delay must be 0–250 ms.');
  }
  check(inRange(input.tokenUseDelayMs, 0, 15), 'Token-use delay must be 0–15 ms.');
  check(inRange(input.usageTimeoutMs, 20, 100), 'PFM timeout must be 20–100 ms.');
  check(inRange(input.durationSeconds, 1, 86400), 'Estimate window must be 1–86,400 seconds.');
  check(inRange(input.queueDepth ?? 100, 1, 1000, true), 'Queue depth must be an integer from 1 to 1,000 waiting requests per poller.');
  if (input.timeoutScope !== 'reply' || input.confirmed) {
    check(inRange(input.timeoutMs ?? 3000, 1, 60000), 'Transaction timeout must be 1–60,000 ms.');
  }
  check(input.timeoutScope === undefined || ['transaction', 'reply'].includes(input.timeoutScope), 'Choose a valid timeout scope.');
  check(input.devices.length > 0 && input.devices.length <= 255, 'Configure 1–255 devices.');
  const seen = new Set<number>();
  input.devices.forEach((device, index) => {
    const label = device.name.trim() || `Device ${index + 1}`;
    check(['poller', 'listener', 'responder'].includes(device.role), `${label}: choose a valid role.`);
    check(inRange(device.mac, 0, device.role === 'responder' ? 254 : 127, true), `${label}: MAC must be 0–${device.role === 'responder' ? 254 : 127}.`);
    check(!seen.has(device.mac), `${label}: duplicate MAC ${device.mac}.`);
    seen.add(device.mac);
    if (device.role !== 'responder') check(device.mac <= input.maxMaster, `${label}: MAC ${device.mac} exceeds Max Master ${input.maxMaster}.`);
    if (device.kind === 'router') check(device.role !== 'responder', `${label}: the modeled router must be a token holder.`);
    if (input.schedulers !== undefined && device.role !== 'responder') {
      check(device.maxInfoFrames === null || inRange(device.maxInfoFrames, 1, 255, true), `${label}: Max Info Frames override must be 1–255.`);
    }
    if (device.role === 'poller' && input.schedulers === undefined) {
      check(inRange(device.pollsPerSecond, 0, 10000), `${label}: polling rate must be 0–10,000 requests/s per target.`);
      check(device.targetMode === undefined || ['single', 'all'].includes(device.targetMode), `${label}: choose a valid polling target mode.`);
      check(device.maxInfoFrames === null || inRange(device.maxInfoFrames, 1, 255, true), `${label}: Max Info Frames override must be 1–255.`);
      if (device.targetMode === 'all' && device.pollsPerSecond > 0) {
        check(input.devices.some(other => other.id !== device.id), `${label}: add another device to poll.`);
      } else if (input.confirmed && device.pollsPerSecond > 0) {
        check(input.devices.some(other => other.id !== device.id && other.mac === device.targetMac), `${label}: choose another configured device as the reply target.`);
      }
    }
  });
  const schedulerIds = new Set<number>();
  for (const s of input.schedulers ?? []) {
    const label = s.name || `Scheduler ${s.id}`;
    check(!schedulerIds.has(s.id), `${label}: duplicate scheduler ID.`);
    schedulerIds.add(s.id);
    if (!s.enabled) continue;
    check(input.devices.some(d => d.id === s.sourceId && d.role === 'poller'), `${label}: select a device that can initiate requests.`);
    check(s.sourceEndpoint === undefined || ['local', 'external'].includes(s.sourceEndpoint), `${label}: select a valid source endpoint.`);
    if (s.sourceEndpoint === 'external') {
      check(input.devices.some(d => d.id === s.sourceId && d.kind === 'router'), `${label}: select an ingress router for the external source.`);
      check(s.targetMode !== 'external', `${label}: two external endpoints do not traverse the modeled MS/TP trunk.`);
    }
    if (s.targetMode === 'external') {
      check(input.devices.some(d => d.mac === s.targetMac && d.id !== s.sourceId && d.kind === 'router'), `${label}: select another router for the external destination.`);
      check(inRange(s.externalReplyDelayMs ?? 10, 0, 250 - input.replyDelayMs), `${label}: total routed reply delay must be ≤250 ms; Reply Postponed is not modeled.`);
    }
    check(Object.hasOwn(MSTP_SERVICES, s.service), `${label}: select a supported service.`);
    check(inRange(s.intervalSeconds, .01, 86400), `${label}: interval must be 0.01–86,400 seconds.`);
    check(inRange(s.startSeconds, 0, 86400), `${label}: start offset must be 0–86,400 seconds.`);
    check(s.runs === null || inRange(s.runs, 1, 1000000, true), `${label}: runs must be a positive integer, or blank for continuous.`);
    const routed = s.sourceEndpoint === 'external' || s.targetMode === 'external';
    if (routed) check(inRange(s.routedNpduBytes ?? 12, 2, 50, true), `${label}: routed NPDU header must be 2–50 bytes.`);
    const npdu = Math.max(input.npduBytes, s.service === 'who-is' ? 6 : 2, routed ? s.routedNpduBytes ?? 12 : 2);
    check(inRange(s.requestBytes, 1, 501 - npdu, true), `${label}: request APDU plus NPDU must fit in 501 bytes.`);
    check(inRange(s.responseBytes, 1, 501 - npdu, true), `${label}: response/I-Am APDU plus NPDU must fit in 501 bytes.`);
    if (s.service !== 'who-is') {
      check(['single', 'all', 'external'].includes(s.targetMode), `${label}: select a valid target mode.`);
      check(input.devices.some(d => d.id !== s.sourceId && (s.targetMode === 'all' || d.mac === s.targetMac)), `${label}: select another configured device as target.`);
    }
  }
  const managers = input.devices.filter(device => device.role !== 'responder').sort((a, b) => a.mac - b.mac);
  check(managers.length > 0, 'At least one token-holding device is required.');
  let active = input.devices.filter(device => device.role === 'poller' && device.pollsPerSecond > 0);
  if (errors.length) return { valid: false as const, errors };

  const frameMs = (apduBytes: number) => (apduBytes + input.npduBytes + 10) * 10 * 1000 / input.baudRate;
  const tokenFrameMs = 80 * 1000 / input.baudRate;
  const turnaroundMs = 40 * 1000 / input.baudRate;
  const requestMs = frameMs(input.requestBytes);
  const responseMs = input.confirmed ? frameMs(input.responseBytes) : 0;
  // Reply delay is measured from the last request bit to the first reply bit,
  // so it includes (rather than adds to) the required turnaround silence.
  const transactionMs = requestMs + turnaroundMs
    + (input.confirmed ? responseMs + Math.max(turnaroundMs, input.replyDelayMs) : 0);
  const gaps = mstpMacGaps(managers.map(device => device.mac), input.maxMaster);
  const pollEvents = gaps.reduce((sum, gap) => sum + gap.unused / (50 + gap.unused), 0);
  const maintenanceMs = pollEvents * (tokenFrameMs + input.usageTimeoutMs);
  // A sole manager keeps the token; this approximates its maintenance cycle
  // using one virtual visit per traffic batch rather than a self-token frame.
  const tokenMs = managers.length * (managers.length > 1 ? tokenFrameMs : 0);
  const accessMs = managers.length * Math.max(turnaroundMs, input.tokenUseDelayMs);
  const overheadMs = tokenMs + accessMs + maintenanceMs;
  const limit = (device: MstpTrafficDevice) => device.maxInfoFrames ?? input.maxInfoFrames;
  const offeredRates = new Map(input.devices.map(device => [device.id, mstpOfferedRate(device, input.devices)]));
  const scheduledLoads = input.schedulers === undefined ? null : mstpSchedulerLoads(input);
  if (scheduledLoads) active = input.devices.filter(d => scheduledLoads.loads.get(d.id)!.rate > 0);
  const cost = (device: MstpTrafficDevice) => {
    const load = scheduledLoads?.loads.get(device.id);
    return load && load.rate > 0 ? load.time / load.rate : transactionMs;
  };
  const rate = (device: MstpTrafficDevice) => scheduledLoads?.loads.get(device.id)?.rate ?? offeredRates.get(device.id)!;
  const framesPerLoadedRotation = active.reduce((sum, device) => sum + limit(device), 0);
  const loadedRotationMs = overheadMs + active.reduce((sum, d) => sum + limit(d) * cost(d), 0);
  let low = overheadMs;
  let high = loadedRotationMs;
  // Monotone, concave budget function has a unique positive crossing.
  for (let step = 0; step < 80; step += 1) {
    const rotation = (low + high) / 2;
    const budget = overheadMs + active.reduce((sum, device) =>
      sum + Math.min(limit(device), rate(device) * rotation / 1000) * cost(device), 0);
    if (budget > rotation) low = rotation;
    else high = rotation;
  }
  const rotationMs = (low + high) / 2;
  const meanTokenWaitMs = rotationMs / 2;
  // Measure completion at the last response bit (or last request bit for an
  // unconfirmed message). The trailing turnaround consumes bus capacity but
  // does not delay completion of the transaction that just finished.
  const exchangeCompletionMs = transactionMs - turnaroundMs;
  const devices = input.devices.map(device => {
    const offered = rate(device);
    const targetCount = scheduledLoads?.loads.get(device.id)?.targets.size ?? mstpPollTargets(device, input.devices).length;
    const completed = offered > 0 ? Math.min(offered, limit(device) * 1000 / rotationMs) : 0;
    const unmet = Math.max(0, offered - completed);
    const limited = unmet > Math.max(1e-6, offered * 1e-6);
    // Uniform arrival phase, with no pre-existing queue. An overloaded poller
    // has no finite steady-state average; an idle device has no samples.
    const meanLatencyMs = offered > 0 && !limited ? meanTokenWaitMs + exchangeCompletionMs : null;
    return { id: device.id, targetCount, offered, completed, unmet, limited, meanLatencyMs };
  });
  const offered = devices.reduce((sum, device) => sum + device.offered, 0);
  const completed = devices.reduce((sum, device) => sum + device.completed, 0);
  const limited = devices.some(device => device.limited);
  // Weight by initiated traffic, not by device count. Do not drop overloaded
  // pollers from the aggregate, which would hide their growing queues.
  const meanLatencyMs = offered > 0 && !limited
    ? devices.reduce((sum, device) => sum + device.offered * (device.meanLatencyMs ?? 0), 0) / offered
    : null;
  const capacity = framesPerLoadedRotation * 1000 / loadedRotationMs;
  const trafficMs = devices.reduce((sum, d) => sum + d.completed * cost(input.devices.find(device => device.id === d.id)!), 0) / 1000 * rotationMs;
  const wireMs = completed * (requestMs + responseMs) / 1000 * rotationMs;
  const queue = simulateMstpQueue(input, {
    requestMs, exchangeCompletionMs, turnaroundMs, tokenFrameMs,
    maintenanceMs: gaps.map(gap => gap.unused / (50 + gap.unused) * (tokenFrameMs + input.usageTimeoutMs))
  });
  return {
    valid: true as const, errors, devices, offered, completed, capacity, queue,
    scheduledOffered: scheduledLoads?.scheduledRate ?? offered,
    limited,
    transactions: completed * input.durationSeconds,
    apdusPerSecond: completed * (input.confirmed ? 2 : 1),
    rotationMs, loadedRotationMs, transactionMs, maintenanceMs,
    tokenMs, accessMs, trafficMs, wireMs,
    emptyAddresses: gaps.reduce((sum, gap) => sum + gap.unused, 0),
    managerCount: managers.length,
    payloadBps: completed * (input.requestBytes + (input.confirmed ? input.responseBytes : 0)) * 8,
    wireUtilization: (wireMs + tokenMs + pollEvents * tokenFrameMs) / rotationMs * 100,
    meanTokenWaitMs, exchangeCompletionMs, meanLatencyMs
  };
}
