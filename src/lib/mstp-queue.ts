import type { MstpThroughputInput } from './mstp-throughput';
import { mstpOfferedRate, mstpPollTargets } from './mstp-traffic';

export interface MstpQueueTiming {
  requestMs: number;
  exchangeCompletionMs: number;
  turnaroundMs: number;
  tokenFrameMs: number;
  /** Amortized maintenance time for each token holder, in MAC order. */
  maintenanceMs: number[];
}

type RequestState = 'waiting' | 'inflight' | 'completed' | 'timedOut';
interface TargetStats {
  sourceId: number; targetMac: number;
  offered: number; completed: number; rejected: number; timedOut: number; pending: number;
  latencySum: number;
}
interface Request { arrival: number; started: number; state: RequestState; target: TargetStats }
interface Event { time: number; priority: number; sequence: number; run: () => void }

/** Small deterministic event heap: completion wins a tie with its deadline. */
class Events {
  private heap: Event[] = [];
  private sequence = 0;
  get length() { return this.heap.length; }
  private before(a: Event, b: Event) {
    return a.time < b.time || (a.time === b.time && (a.priority < b.priority
      || (a.priority === b.priority && a.sequence < b.sequence)));
  }
  add(time: number, priority: number, run: () => void) {
    const event = { time, priority, sequence: this.sequence++, run };
    let index = this.heap.length;
    this.heap.push(event);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(event, this.heap[parent])) break;
      this.heap[index] = this.heap[parent];
      index = parent;
    }
    this.heap[index] = event;
  }
  pop() {
    const first = this.heap[0];
    const last = this.heap.pop()!;
    if (this.heap.length) {
      let index = 0;
      while (index * 2 + 1 < this.heap.length) {
        let child = index * 2 + 1;
        if (child + 1 < this.heap.length && this.before(this.heap[child + 1], this.heap[child])) child++;
        if (!this.before(this.heap[child], last)) break;
        this.heap[index] = this.heap[child];
        index = child;
      }
      this.heap[index] = last;
    }
    return first;
  }
}

/** Finite-window FIFO model with periodic arrivals and an initially empty bus.
 * Samples at most 60 s / 200,000 events to keep live calculator updates bounded.
 * No retries. An application deadline cannot interrupt bytes already on the bus:
 * late replies still occupy wire time, but do not count as successful completions.
 */
export function simulateMstpQueue(input: MstpThroughputInput, timing: MstpQueueTiming) {
  const depthLimit = input.queueDepth ?? 100;
  const timeoutMs = input.timeoutMs ?? 3000;
  const scope = input.timeoutScope ?? 'transaction';
  const endMs = Math.min(input.durationSeconds, 60) * 1000;
  const events = new Events();
  let now = 0;
  let processed = 0;
  let totalWaiting = 0;
  let peakTotalWaiting = 0;
  const stats = input.devices.map(device => ({
    id: device.id, offered: 0, completed: 0, rejected: 0, timedOut: 0,
    pending: 0, waiting: 0, peakDepth: 0, queueArea: 0, lastQueueChange: 0,
    latencySum: 0, waitSum: 0
  }));
  const queues = new Map(stats.map(stat => [stat.id, { requests: [] as Request[], head: 0, stat }]));
  const managers = input.devices.filter(device => device.role !== 'responder').sort((a, b) => a.mac - b.mac);
  const active = input.devices.filter(device => device.role === 'poller' && device.pollsPerSecond > 0);
  const targets: TargetStats[] = [];
  function changeWaiting(queue: typeof stats[number], delta: number) {
    queue.queueArea += queue.waiting * (now - queue.lastQueueChange);
    queue.lastQueueChange = now;
    queue.waiting += delta;
    queue.peakDepth = Math.max(queue.peakDepth, queue.waiting);
    totalWaiting += delta;
    peakTotalWaiting = Math.max(peakTotalWaiting, totalWaiting);
  }
  function expire(id: number, request: Request) {
    if (request.state !== 'waiting' && request.state !== 'inflight') return;
    const queue = queues.get(id)!;
    if (request.state === 'waiting') changeWaiting(queue.stat, -1);
    request.state = 'timedOut';
    queue.stat.timedOut++;
    queue.stat.pending--;
    request.target.timedOut++;
    request.target.pending--;
  }
  active.forEach((device, index) => {
    const destinations = mstpPollTargets(device, input.devices).map(targetMac => ({
      sourceId: device.id, targetMac, offered: 0, completed: 0, rejected: 0, timedOut: 0, pending: 0, latencySum: 0
    }));
    targets.push(...destinations);
    if (destinations.length === 0) return;
    const interval = 1000 / mstpOfferedRate(device, input.devices);
    // Spread pollers over their arrival periods; reproducible without random seeds.
    const phase = (index + 0.5) / active.length;
    function arrive(sequence: number) {
      const queue = queues.get(device.id)!;
      // Round-robin unicast destinations: each gets the configured per-target
      // rate, while requests all enter the same initiator's FIFO queue.
      const target = destinations[sequence % destinations.length];
      queue.stat.offered++;
      target.offered++;
      if (queue.stat.waiting >= depthLimit) { queue.stat.rejected++; target.rejected++; }
      else {
        const request: Request = { arrival: now, started: 0, state: 'waiting', target };
        queue.requests.push(request);
        queue.stat.pending++;
        target.pending++;
        changeWaiting(queue.stat, 1);
        if (scope === 'transaction') events.add(now + timeoutMs, 1, () => expire(device.id, request));
      }
      events.add((sequence + 1 + phase) * interval, 2, () => arrive(sequence + 1));
    }
    events.add(phase * interval, 2, () => arrive(0));
  });
  function visit(index: number) {
    const device = managers[index];
    const queue = queues.get(device.id)!;
    let sent = 0;
    function pass() {
      const tokenMs = managers.length > 1 ? timing.tokenFrameMs : 0;
      events.add(now + tokenMs + timing.maintenanceMs[index], 3, () => visit((index + 1) % managers.length));
    }
    function send() {
      while (queue.head < queue.requests.length && queue.requests[queue.head].state !== 'waiting') queue.head++;
      if (queue.head > 1024) { queue.requests.splice(0, queue.head); queue.head = 0; }
      if (device.role !== 'poller' || sent >= (device.maxInfoFrames ?? input.maxInfoFrames) || queue.stat.waiting === 0) { pass(); return; }
      const request = queue.requests[queue.head++];
      changeWaiting(queue.stat, -1);
      request.state = 'inflight';
      request.started = now;
      sent++;
      if (scope === 'reply' && input.confirmed) {
        events.add(now + timing.requestMs + timeoutMs, 1, () => expire(device.id, request));
      }
      events.add(now + timing.exchangeCompletionMs, 0, () => {
        if (request.state === 'inflight') {
          request.state = 'completed';
          queue.stat.completed++;
          queue.stat.pending--;
          request.target.completed++;
          request.target.pending--;
          request.target.latencySum += now - request.arrival;
          queue.stat.latencySum += now - request.arrival;
          queue.stat.waitSum += request.started - request.arrival;
        }
        events.add(now + timing.turnaroundMs, 3, send);
      });
    }
    events.add(now + Math.max(timing.turnaroundMs, input.tokenUseDelayMs), 3, send);
  }
  if (active.length) events.add(0, 3, () => visit(0));
  while (events.length && processed < 200_000) {
    const event = events.pop();
    if (event.time > endMs) { now = endMs; break; }
    now = event.time;
    event.run();
    processed++;
  }
  const eventLimitReached = processed >= 200_000 && now < endMs;
  const sampleMs = eventLimitReached ? now : endMs;
  const seconds = sampleMs / 1000;
  const devices = stats.map(stat => {
    const area = stat.queueArea + stat.waiting * (sampleMs - stat.lastQueueChange);
    return {
      id: stat.id, offered: stat.offered, completed: stat.completed, rejected: stat.rejected,
      timedOut: stat.timedOut, pending: stat.pending, waiting: stat.waiting, peakDepth: stat.peakDepth,
      meanDepth: sampleMs > 0 ? area / sampleMs : 0,
      completedPerSecond: seconds > 0 ? stat.completed / seconds : 0,
      meanLatencyMs: stat.completed > 0 ? stat.latencySum / stat.completed : null,
      meanWaitMs: stat.completed > 0 ? stat.waitSum / stat.completed : null
    };
  });
  const sum = (key: 'offered' | 'completed' | 'rejected' | 'timedOut' | 'pending' | 'waiting' | 'meanDepth') =>
    devices.reduce((total, device) => total + device[key], 0);
  const completed = sum('completed');
  return {
    targets: targets.map(target => ({
      sourceId: target.sourceId, targetMac: target.targetMac, offered: target.offered,
      completed: target.completed, rejected: target.rejected, timedOut: target.timedOut, pending: target.pending,
      completedPerSecond: seconds > 0 ? target.completed / seconds : 0,
      meanLatencyMs: target.completed > 0 ? target.latencySum / target.completed : null
    })),
    devices, sampleSeconds: seconds, eventLimitReached, projected: sampleMs < input.durationSeconds * 1000,
    offered: sum('offered'), completed, rejected: sum('rejected'), timedOut: sum('timedOut'),
    pending: sum('pending'), waiting: sum('waiting'), peakDepth: peakTotalWaiting, meanDepth: sum('meanDepth'),
    completedPerSecond: seconds > 0 ? completed / seconds : 0,
    meanLatencyMs: completed > 0 ? stats.reduce((total, stat) => total + stat.latencySum, 0) / completed : null,
    meanWaitMs: completed > 0 ? stats.reduce((total, stat) => total + stat.waitSum, 0) / completed : null
  };
}
