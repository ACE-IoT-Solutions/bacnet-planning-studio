import type { MstpThroughputInput } from './mstp-throughput';
import { mstpStreams, mstpServiceTiming, type MstpStream } from './mstp-schedulers';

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
  sourceId: number; targetMac: number; schedulerId: string; service: string;
  offered: number; completed: number; rejected: number; timedOut: number; pending: number;
  expiredWaiting: number; expiredInFlight: number;
  waiting: number; inFlight: number;
  latencySum: number; waitSum: number;
}
interface Request { arrival: number; started: number; state: RequestState; target: TargetStats; stream: MstpStream; timing: ReturnType<typeof mstpServiceTiming> }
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
    latencySum: 0, waitSum: 0, iamSent: 0, routedIngress: 0, routedIngressCompleted: 0, routedEgress: 0, forwarding: 0, peakForwarding: 0, forwardingArea: 0, forwardingChanged: 0
  }));
  const queues = new Map(stats.map(stat => [stat.id, { requests: [] as Request[], head: 0, stat }]));
  const managers = input.devices.filter(device => device.role !== 'responder').sort((a, b) => a.mac - b.mac);
  const streams = mstpStreams(input);
  const discoveryExpected = new Map<string, number>();
  const discoverySent = new Map<string, number>();
  const wireSpans: { start: number; end: number }[] = [];
  let dataFrames = 0;
  function recordWire(start: number, duration: number, data = false, sent?: () => void) {
    if (duration <= 0) return;
    wireSpans.push({ start, end: start + duration });
    if (data) events.add(start + duration, 0, () => { dataFrames++; sent?.(); });
  }
  const targets: TargetStats[] = [];
  const targetIndex = new Map<string, TargetStats>();
  function changeWaiting(queue: typeof stats[number], delta: number) {
    queue.queueArea += queue.waiting * (now - queue.lastQueueChange);
    queue.lastQueueChange = now;
    queue.waiting += delta;
    queue.peakDepth = Math.max(queue.peakDepth, queue.waiting);
    totalWaiting += delta;
    peakTotalWaiting = Math.max(peakTotalWaiting, totalWaiting);
  }
  function forwarding(id: number, delta: number) {
    const stat = queues.get(id)!.stat;
    stat.forwardingArea += stat.forwarding * (now - stat.forwardingChanged);
    stat.forwardingChanged = now;
    stat.forwarding += delta;
    stat.peakForwarding = Math.max(stat.peakForwarding, stat.forwarding);
  }
  function expire(id: number, request: Request) {
    if (request.state !== 'waiting' && request.state !== 'inflight') return;
    const queue = queues.get(id)!;
    if (request.state === 'waiting') changeWaiting(queue.stat, -1);
    if (request.state === 'waiting') { request.target.expiredWaiting++; request.target.waiting--; }
    else { request.target.expiredInFlight++; request.target.inFlight--; }
    request.state = 'timedOut';
    queue.stat.timedOut++;
    queue.stat.pending--;
    request.target.timedOut++;
    request.target.pending--;
  }
  function targetStats(stream: MstpStream, mac: number, iam = false) {
    const service = iam ? 'i-am' : stream.service;
    const key = `${stream.id}:${stream.sourceId}:${mac}:${service}`;
    let target = targetIndex.get(key);
    if (!target) {
      target = { sourceId: stream.sourceId, targetMac: mac, schedulerId: stream.id, service,
        offered: 0, completed: 0, rejected: 0, timedOut: 0, pending: 0, expiredWaiting: 0, expiredInFlight: 0, waiting: 0, inFlight: 0, latencySum: 0, waitSum: 0 };
      targets.push(target);
      targetIndex.set(key, target);
    }
    return target;
  }
  function enqueue(stream: MstpStream, target: TargetStats) {
    const queue = queues.get(stream.sourceId)!;
    queue.stat.offered++;
    if (stream.sourceExternal && target.service !== 'i-am') queue.stat.routedIngress++;
    target.offered++;
    if (queue.stat.waiting >= depthLimit) { queue.stat.rejected++; target.rejected++; return; }
    const serviceTiming = stream.service === 'custom' && target.service !== 'i-am' ? {
      requestMs: timing.requestMs, exchangeCompletionMs: timing.exchangeCompletionMs,
      responseMs: stream.confirmed ? Math.max(0, timing.exchangeCompletionMs - timing.requestMs - Math.max(timing.turnaroundMs, input.replyDelayMs)) : 0,
      replyDelayMs: stream.confirmed ? Math.max(timing.turnaroundMs, input.replyDelayMs) : 0
    } : mstpServiceTiming(input, stream);
    const request: Request = { arrival: now, started: 0, state: 'waiting', target, stream, timing: serviceTiming };
    queue.requests.push(request);
    queue.stat.pending++; target.pending++; target.waiting++;
    changeWaiting(queue.stat, 1);
    if (scope === 'transaction') events.add(now + timeoutMs, 1, () => expire(stream.sourceId, request));
  }
  streams.forEach(stream => {
    const destinations = stream.targets.map(mac => targetStats(stream, mac));
    if (!destinations.length) return;
    function arrive(sequence: number) {
      if (now >= endMs) return; // Half-open arrival window; completions at its end still count.
      enqueue(stream, destinations[sequence % destinations.length]);
      if (sequence + 1 < stream.count) events.add(stream.startMs + (sequence + 1) * stream.intervalMs, 2, () => arrive(sequence + 1));
    }
    if (stream.count > 0) events.add(stream.startMs, 2, () => arrive(0));
  });
  function visit(index: number) {
    const device = managers[index];
    const queue = queues.get(device.id)!;
    let sent = 0;
    function pass() {
      const tokenMs = managers.length > 1 ? timing.tokenFrameMs : 0;
      recordWire(now, tokenMs);
      const maintenanceWire = timing.maintenanceMs[index] * timing.tokenFrameMs / (timing.tokenFrameMs + input.usageTimeoutMs);
      recordWire(now + tokenMs, maintenanceWire);
      events.add(now + tokenMs + timing.maintenanceMs[index], 3, () => visit((index + 1) % managers.length));
    }
    function send() {
      while (queue.head < queue.requests.length && queue.requests[queue.head].state !== 'waiting') queue.head++;
      if (queue.head > 1024) { queue.requests.splice(0, queue.head); queue.head = 0; }
      if (sent >= (device.maxInfoFrames ?? input.maxInfoFrames) || queue.stat.waiting === 0) { pass(); return; }
      const request = queue.requests[queue.head++];
      changeWaiting(queue.stat, -1);
      request.state = 'inflight';
      request.target.waiting--; request.target.inFlight++;
      request.started = now;
      sent++;
      if (request.stream.destinationExternal && request.stream.routingRouterId !== undefined) {
        const routerId = request.stream.routingRouterId;
        events.add(now + request.timing.requestMs, 0, () => {
          queues.get(routerId)!.stat.routedEgress++;
          forwarding(routerId, 1);
        });
      }
      recordWire(now, request.timing.requestMs, true, request.target.service === 'i-am' ? () => {
        queue.stat.iamSent++;
        discoverySent.set(request.stream.id, (discoverySent.get(request.stream.id) ?? 0) + 1);
      } : undefined);
      recordWire(now + request.timing.requestMs + request.timing.replyDelayMs, request.timing.responseMs, true);
      if (scope === 'reply' && request.stream.confirmed) {
        events.add(now + request.timing.requestMs + timeoutMs, 1, () => expire(device.id, request));
      }
      events.add(now + request.timing.exchangeCompletionMs, 0, () => {
        if (request.state === 'inflight') {
          request.state = 'completed';
          queue.stat.completed++;
          if (request.stream.sourceExternal && request.target.service !== 'i-am') queue.stat.routedIngressCompleted++;
          queue.stat.pending--;
          request.target.completed++;
          request.target.pending--;
          request.target.inFlight--;
          request.target.latencySum += now - request.arrival;
          request.target.waitSum += request.started - request.arrival;
          queue.stat.latencySum += now - request.arrival;
          queue.stat.waitSum += request.started - request.arrival;
        }
        if (request.stream.destinationExternal && request.stream.routingRouterId !== undefined) forwarding(request.stream.routingRouterId, -1);
        // Discovery is unconfirmed: receivers queue their own I-Am, even if
        // the sender's application deadline elapsed during the broadcast.
        if (request.stream.service === 'who-is') {
          const respondents = managers.filter(d => d.id !== device.id);
          discoveryExpected.set(request.stream.id, (discoveryExpected.get(request.stream.id) ?? 0) + respondents.length);
          events.add(now + input.replyDelayMs, 2, () => {
            for (const respondent of respondents) {
              const iam: MstpStream = { ...request.stream, sourceId: respondent.id, confirmed: false,
                service: 'custom', requestBytes: request.stream.responseBytes, responseBytes: 0, targets: [255],
                sourceExternal: false, destinationExternal: false, externalReplyDelayMs: 0 };
              // "i-am" uses its own unconfirmed wire timing, never the legacy custom exchange.
              const target = targetStats(iam, 255, true);
              enqueue(iam, target);
            }
          });
        }
        events.add(now + timing.turnaroundMs, 3, send);
      });
    }
    events.add(now + Math.max(timing.turnaroundMs, input.tokenUseDelayMs), 3, send);
  }
  if (streams.length) events.add(0, 3, () => visit(0));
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
      id: stat.id, router: { ingressOffered: stat.routedIngress, ingressCompleted: stat.routedIngressCompleted,
        egressForwarded: stat.routedEgress, forwardingInFlight: stat.forwarding, peakForwarding: stat.peakForwarding,
        meanForwarding: sampleMs > 0 ? (stat.forwardingArea + stat.forwarding * (sampleMs - stat.forwardingChanged)) / sampleMs : 0 }, iamSent: stat.iamSent, offered: stat.offered, completed: stat.completed, rejected: stat.rejected,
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
  const summarize = (items: TargetStats[]) => {
    const total = (key: 'offered' | 'completed' | 'rejected' | 'timedOut' | 'pending' | 'expiredWaiting' | 'expiredInFlight') => items.reduce((sum, t) => sum + t[key], 0);
    const completed = total('completed');
    return { offered: total('offered'), completed, rejected: total('rejected'), timedOut: total('timedOut'), pending: total('pending'), expiredWaiting: total('expiredWaiting'), expiredInFlight: total('expiredInFlight'),
      completedPerSecond: seconds > 0 ? completed / seconds : 0,
      meanLatencyMs: completed > 0 ? items.reduce((sum, t) => sum + t.latencySum, 0) / completed : null,
      meanWaitMs: completed > 0 ? items.reduce((sum, t) => sum + t.waitSum, 0) / completed : null };
  };
  return {
    scheduled: summarize(targets.filter(t => t.service !== 'i-am')),
    discovery: { ...summarize(targets.filter(t => t.service === 'i-am')), sent: [...discoverySent.values()].reduce((sum, n) => sum + n, 0), expected: [...discoveryExpected.values()].reduce((sum, n) => sum + n, 0) },
    schedulers: streams.map(stream => ({ id: stream.id, name: stream.name, service: stream.service,
      ...summarize(targets.filter(t => t.schedulerId === stream.id && t.service !== 'i-am')),
      discovery: { ...summarize(targets.filter(t => t.schedulerId === stream.id && t.service === 'i-am')), sent: discoverySent.get(stream.id) ?? 0, expected: discoveryExpected.get(stream.id) ?? 0 } })),
    dataFrames, wireBusyMs: wireSpans.reduce((sum, span) => sum + Math.max(0, Math.min(span.end, sampleMs) - Math.min(span.start, sampleMs)), 0),
    targets: targets.map(target => ({
      sourceId: target.sourceId, targetMac: target.targetMac, schedulerId: target.schedulerId, service: target.service, offered: target.offered,
      completed: target.completed, rejected: target.rejected, timedOut: target.timedOut, pending: target.pending,
      expiredWaiting: target.expiredWaiting, expiredInFlight: target.expiredInFlight, waiting: target.waiting, inFlight: target.inFlight,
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
