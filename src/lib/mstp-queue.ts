import type { MstpThroughputInput } from './mstp-throughput';
import { mstpStreams, mstpServiceTiming, type MstpStream } from './mstp-schedulers';
import { responseTiming } from './device-timing';
import { arc156PacketMs, reconfigurationWindows } from './serial-timing';
import { summarizeRefreshes } from './mstp-freshness';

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
interface Request { arrival: number; started: number; state: RequestState; target: TargetStats; stream: MstpStream; timing: ReturnType<typeof mstpServiceTiming>; replyTo?: Request; retries: number; holdsSlot?: boolean }
interface Event { time: number; priority: number; sequence: number; run: () => void }

/** Small deterministic event heap: completion wins a tie with its deadline. */
class Events {
  private heap: Event[] = [];
  private sequence = 0;
  get length() { return this.heap.length; }
  get nextTime() { return this.heap[0]?.time ?? Infinity; }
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
 * Retries rejoin the source FIFO after an in-flight deadline. An application deadline cannot interrupt bytes already on the bus:
 * late replies still occupy wire time, but do not count as successful completions.
 */
export function simulateMstpQueue(input: MstpThroughputInput, timing: MstpQueueTiming) {
  const arc = input.protocol === 'arc156';
  const blackouts = arc ? reconfigurationWindows(input.arc156!.reconfigurations) : [];
  let directedPackets = 0;
  const rotations: number[] = [];
  let lastRotation: number | null = null;
  const depthLimit = input.queueDepth ?? 100;
  const timeoutMs = input.timeoutMs ?? 3000;
  const scope = input.timeoutScope ?? 'transaction';
  let retryAttempts = 0;
  const backoffPolicies = new Map(input.devices.map(d => [d.id, d]));
  const backoffs = new Map<string, { failures: number; until: number }>();
  const backoffCounts = new Map<string, { sourceId: number; targetMac: number; schedulerId: string; suppressed: number; activations: number }>();
  // Forwarding a client's request does not make the ingress router its requester.
  function backoffKey(stream: MstpStream, target: TargetStats) {
    if (!stream.confirmed || stream.sourceExternal || target.service === 'i-am'
      || backoffPolicies.get(stream.sourceId)?.backoffMode !== 'fixed') return null;
    return `${stream.sourceId}:${stream.destinationExternal ? 'external' : 'local'}:${target.targetMac}`;
  }
  function backoffCount(stream: MstpStream, target: TargetStats) {
    const key = `${stream.sourceId}:${stream.id}:${target.targetMac}`;
    if (!backoffCounts.has(key)) backoffCounts.set(key, { sourceId: stream.sourceId, targetMac: target.targetMac, schedulerId: stream.id, suppressed: 0, activations: 0 });
    return backoffCounts.get(key)!;
  }
  function cooling(stream: MstpStream, target: TargetStats) {
    const key = backoffKey(stream, target);
    return key !== null && (backoffs.get(key)?.until ?? 0) > now;
  }
  function failedCycle(request: Request) {
    const key = backoffKey(request.stream, request.target);
    if (key === null || cooling(request.stream, request.target)) return;
    const policy = backoffPolicies.get(request.stream.sourceId)!;
    const state = backoffs.get(key) ?? { failures: 0, until: 0 };
    state.failures++;
    if (state.failures >= (policy.backoffFailureThreshold ?? 1)) {
      state.failures = 0; state.until = now + (policy.backoffSeconds ?? 30) * 1000;
      backoffCount(request.stream, request.target).activations++;
    }
    backoffs.set(key, state);
  }
  const endMs = Math.min(input.durationSeconds, 60) * 1000;
  const events = new Events();
  let now = 0;
  let processed = 0;
  let totalWaiting = 0;
  let peakTotalWaiting = 0;
  const stats = input.devices.map(device => ({
    id: device.id, offered: 0, completed: 0, rejected: 0, timedOut: 0,
    pending: 0, waiting: 0, peakDepth: 0, queueArea: 0, lastQueueChange: 0,
    latencySum: 0, waitSum: 0, iamSent: 0, routedIngress: 0, routedIngressCompleted: 0, routedEgress: 0, forwarding: 0, peakForwarding: 0, forwardingArea: 0, forwardingChanged: 0,
    replyOffered: 0, replySent: 0, replyRejected: 0, replyWaiting: 0, linkTimeouts: 0, packetsSent: 0
  }));
  const queues = new Map(stats.map(stat => [stat.id, { requests: [] as Request[], head: 0, active: 0, stat }]));
  const managers = input.devices.filter(device => device.role !== 'responder' && !device.offline).sort((a, b) => a.mac - b.mac);
  const streams = mstpStreams(input);
  const freshness = streams.flatMap(stream => stream.confirmed && !stream.destinationExternal && ['read-property', 'read-property-multiple', 'custom'].includes(stream.service)
    ? stream.targets.filter(mac => input.devices.some(d => d.mac === mac && !d.offline)).map(mac => ({ schedulerId: stream.id, sourceId: stream.sourceId, targetMac: mac, updates: [] as number[] })) : []);
  const freshnessByKey = new Map(freshness.map(f => [`${f.schedulerId}:${f.sourceId}:${f.targetMac}`, f]));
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
    const wasInFlight = request.state === 'inflight';
    if (request.holdsSlot) { queue.active--; request.holdsSlot = false; }
    if (request.state === 'waiting') changeWaiting(queue.stat, -1);
    if (request.state === 'waiting') { request.target.expiredWaiting++; request.target.waiting--; }
    else { request.target.expiredInFlight++; request.target.inFlight--; }
    request.state = 'timedOut';
    queue.stat.timedOut++;
    queue.stat.pending--;
    request.target.timedOut++;
    request.target.pending--;
    if (wasInFlight && now < endMs && request.stream.confirmed && request.retries < (input.retryCount ?? 0) && !cooling(request.stream, request.target)) {
      retryAttempts++;
      if (!enqueue(request.stream, request.target, request.retries + 1)) failedCycle(request);
    } else if (wasInFlight && request.stream.confirmed) failedCycle(request);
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
  function enqueue(stream: MstpStream, target: TargetStats, retries = 0) {
    const queue = queues.get(stream.sourceId)!;
    queue.stat.offered++;
    if (stream.sourceExternal && target.service !== 'i-am') queue.stat.routedIngress++;
    target.offered++;
    if (queue.stat.waiting >= depthLimit) { queue.stat.rejected++; target.rejected++; return false; }
    const serviceTiming = stream.service === 'custom' && target.service !== 'i-am' ? {
      requestMs: timing.requestMs, exchangeCompletionMs: timing.exchangeCompletionMs,
      responseMs: stream.confirmed ? Math.max(0, timing.exchangeCompletionMs - timing.requestMs - Math.max(timing.turnaroundMs, input.replyDelayMs)) : 0,
      replyDelayMs: stream.confirmed ? Math.max(timing.turnaroundMs, input.replyDelayMs) : 0
    } : mstpServiceTiming(input, stream, target.targetMac);
    const request: Request = { arrival: now, started: 0, state: 'waiting', target, stream, timing: serviceTiming, retries };
    queue.requests.push(request);
    queue.stat.pending++; target.pending++; target.waiting++;
    changeWaiting(queue.stat, 1);
    if (scope === 'transaction') events.add(now + timeoutMs, 1, () => expire(stream.sourceId, request));
    return true;
  }
  streams.forEach(stream => {
    const destinations = stream.targets.map(mac => targetStats(stream, mac));
    if (!destinations.length) return;
    function arrive(sequence: number) {
      if (now >= endMs) return; // Half-open arrival window; completions at its end still count.
      const target = destinations[sequence % destinations.length];
      if (cooling(stream, target)) backoffCount(stream, target).suppressed++;
      else enqueue(stream, target);
      if (sequence + 1 < stream.count) events.add(stream.startMs + (sequence + 1) * stream.intervalMs, 2, () => arrive(sequence + 1));
    }
    if (stream.count > 0) events.add(stream.startMs, 2, () => arrive(0));
  });
  function complete(request: Request) {
    if (request.state !== 'inflight') return;
    request.state = 'completed';
    const key = backoffKey(request.stream, request.target);
    if (key !== null) backoffs.delete(key);
    const stat = queues.get(request.stream.sourceId)!.stat;
    if (request.holdsSlot) { queues.get(request.stream.sourceId)!.active--; request.holdsSlot = false; }
    freshnessByKey.get(`${request.stream.id}:${request.stream.sourceId}:${request.target.targetMac}`)?.updates.push(now);
    stat.completed++; stat.pending--;
    if (request.stream.sourceExternal && request.target.service !== 'i-am') stat.routedIngressCompleted++;
    request.target.completed++; request.target.pending--; request.target.inFlight--;
    request.target.latencySum += now - request.arrival;
    request.target.waitSum += request.started - request.arrival;
    stat.latencySum += now - request.arrival; stat.waitSum += request.started - request.arrival;
  }
  function discover(request: Request) {
    const respondents = request.stream.whoIsReplyMacs === undefined ? managers.filter(d => d.id !== request.stream.sourceId) : request.stream.whoIsReplyMacs.map(mac => managers.find(d => d.mac === mac)).filter((d): d is typeof managers[number] => !!d && d.id !== request.stream.sourceId);
    discoveryExpected.set(request.stream.id, (discoveryExpected.get(request.stream.id) ?? 0) + respondents.length);
    for (const respondent of respondents) events.add(now + responseTiming(input, respondent, 'who-is').delayMs, 2, () => {
      const iam: MstpStream = { ...request.stream, sourceId: respondent.id, confirmed: false, service: 'custom',
        requestBytes: request.stream.responseBytes, responseBytes: 0, targets: [arc ? 0 : 255], sourceExternal: false, destinationExternal: false, externalReplyDelayMs: 0 };
      enqueue(iam, targetStats(iam, arc ? 0 : 255, true));
    });
  }
  function queueDeferredReply(parent: Request) {
    if (parent.stream.destinationExternal && parent.stream.routingRouterId !== undefined) forwarding(parent.stream.routingRouterId, -1);
    const target = input.devices.find(d => d.mac === parent.target.targetMac)!;
    if (target.offline) return;
    const queue = queues.get(target.id)!;
    queue.stat.replyOffered++;
    if (queue.stat.waiting >= depthLimit) { queue.stat.replyRejected++; return; }
    const reply: Request = { ...parent, arrival: now, started: 0, state: 'waiting', replyTo: parent };
    queue.requests.push(reply); queue.stat.replyWaiting++; changeWaiting(queue.stat, 1);
  }
  function sendArc(request: Request, deviceId: number, pass: () => void) {
    const queue = queues.get(deviceId)!;
    const parent = request.replyTo;
    const broadcast = !parent && request.target.targetMac === 0;
    changeWaiting(queue.stat, -1);
    request.state = 'inflight'; request.started = now;
    if (parent) queue.stat.replyWaiting--;
    else {
      request.target.waiting--; request.target.inFlight++;
    }
    const gap = input.arc156!.turnaroundMs;
    const fbeMs = 39 * 1000 / 156250, ackMs = 17 * 1000 / 156250, idleMs = 9 * 1000 / 156250;
    const missing = !broadcast && (input.devices.find(d => d.mac === request.target.targetMac)?.offline || input.arc156!.unresponsiveEvery > 0 && ++directedPackets % input.arc156!.unresponsiveEvery === 0);
    const prefix = broadcast ? 0 : fbeMs + gap + ackMs + gap;
    const packetStart = now + prefix;
    if (!parent) request.started = packetStart;
    const packetMs = arc156PacketMs(parent ? parent.stream.responseBytes : request.stream.requestBytes, request.stream.npduBytes);
    if (!parent && scope === 'reply' && request.stream.confirmed) events.add((missing ? now + fbeMs : packetStart + packetMs) + timeoutMs, 1, () => expire(deviceId, request));
    if (missing) {
      queue.stat.linkTimeouts++;
      recordWire(now, fbeMs);
      if (parent) request.state = 'completed'; // discarded physical reply; parent awaits its application deadline
      events.add(now + fbeMs + input.arc156!.linkTimeoutMs + idleMs, 3, pass);
      return;
    }
    if (!broadcast) { recordWire(now, fbeMs); recordWire(now + fbeMs + gap, ackMs); }
    recordWire(packetStart, packetMs, true, () => {
      queue.stat.packetsSent++;
      if (request.target.service === 'i-am') { queue.stat.iamSent++; discoverySent.set(request.stream.id, (discoverySent.get(request.stream.id) ?? 0) + 1); }
    });
    const packetEnd = packetStart + packetMs;
    if (!broadcast) recordWire(packetEnd + gap, ackMs);
    events.add(packetEnd, 0, () => {
      if (parent) {
        request.state = 'completed'; queue.stat.replySent++; complete(parent);
      } else if (request.stream.confirmed) {
        if (request.stream.destinationExternal && request.stream.routingRouterId !== undefined) {
          queues.get(request.stream.routingRouterId)!.stat.routedEgress++; forwarding(request.stream.routingRouterId, 1);
        }
        events.add(now + request.timing.replyDelayMs, 2, () => queueDeferredReply(request));
      } else {
        complete(request);
        if (request.stream.service === 'who-is') discover(request);
      }
    });
    events.add(packetEnd + (broadcast ? gap : gap + ackMs + idleMs), 3, pass);
  }
  function visit(index: number) {
    const blackout = blackouts.find(w => now >= w.start && now < w.end);
    if (blackout) { events.add(blackout.end, 3, () => visit(index)); return; }
    if (index === 0) { if (lastRotation !== null) rotations.push(now - lastRotation); lastRotation = now; }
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
    // An empty ARC156 visit can skip its access-delay event only when nothing
    // can arrive before it would dispatch. This keeps a normal 60s sample
    // within the event budget without changing same-time arrival ordering.
    const ready = now + timing.turnaroundMs;
    if (arc && queue.stat.waiting === 0 && events.nextTime > ready && !blackouts.some(w => ready >= w.start && ready < w.end)) {
      const tokenMs = managers.length > 1 ? timing.tokenFrameMs : 0;
      recordWire(ready, tokenMs);
      events.add(ready + tokenMs, 3, () => visit((index + 1) % managers.length));
      return;
    }
    function send() {
      const blackout = blackouts.find(w => now >= w.start && now < w.end);
      if (blackout) { events.add(blackout.end, 3, send); return; }
      while (queue.head < queue.requests.length && queue.requests[queue.head].state !== 'waiting') queue.head++;
      if (queue.head > 1024) { queue.requests.splice(0, queue.head); queue.head = 0; }
      if (sent >= (arc ? 1 : device.maxInfoFrames ?? input.maxInfoFrames) || queue.stat.waiting === 0) { pass(); return; }
      const request = queue.requests[queue.head++];
      if (!request.replyTo && request.stream.confirmed) {
        if ((input.maxOutstanding ?? 0) > 0 && queue.active >= input.maxOutstanding!) { queue.head--; pass(); return; }
        queue.active++; request.holdsSlot = true;
      }
      if (arc) { sent++; sendArc(request, device.id, pass); return; }
      if (request.replyTo) {
        const parent = request.replyTo;
        changeWaiting(queue.stat, -1); queue.stat.replyWaiting--; request.state = 'inflight'; sent++;
        recordWire(now, parent.timing.responseMs, true);
        events.add(now + parent.timing.responseMs, 0, () => {
          request.state = 'completed'; queue.stat.replySent++; complete(parent);
          events.add(now + timing.turnaroundMs, 3, send);
        });
        return;
      }
      changeWaiting(queue.stat, -1);
      request.state = 'inflight';
      request.target.waiting--; request.target.inFlight++;
      request.started = now;
      sent++;
      if (request.stream.destinationExternal && request.stream.routingRouterId !== undefined && !input.devices.find(d => d.mac === request.target.targetMac)?.offline) {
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
      if (request.stream.confirmed && input.devices.find(d => d.mac === request.target.targetMac)?.offline) {
        // Link silence holds this token visit only until reply-start timeout.
        // The application deadline can be much longer and consumes a source slot.
        const requestEnd = now + request.timing.requestMs;
        if (scope === 'reply') events.add(requestEnd + timeoutMs, 1, () => expire(device.id, request));
        events.add(requestEnd + (input.replyStartTimeoutMs ?? 255) + timing.turnaroundMs, 3, send);
        return;
      }
      if (request.stream.confirmed && request.stream.replyMode === 'postponed') {
        const requestEnd = now + request.timing.requestMs;
        const postponedStart = requestEnd + Math.max(timing.turnaroundMs, input.replyDelayMs);
        const postponedEnd = postponedStart + timing.tokenFrameMs;
        recordWire(postponedStart, timing.tokenFrameMs);
        if (scope === 'reply') events.add(requestEnd + timeoutMs, 1, () => expire(device.id, request));
        events.add(Math.max(postponedEnd, requestEnd + request.timing.replyDelayMs), 2, () => queueDeferredReply(request));
        events.add(postponedEnd + timing.turnaroundMs, 3, send);
        return;
      }
      recordWire(now + request.timing.requestMs + request.timing.replyDelayMs, request.timing.responseMs, true);
      if (scope === 'reply' && request.stream.confirmed) {
        events.add(now + request.timing.requestMs + timeoutMs, 1, () => expire(device.id, request));
      }
      events.add(now + request.timing.exchangeCompletionMs, 0, () => {
        complete(request);
        if (request.stream.destinationExternal && request.stream.routingRouterId !== undefined) forwarding(request.stream.routingRouterId, -1);
        // Discovery is unconfirmed: receivers queue their own I-Am, even if
        // the sender's application deadline elapsed during the broadcast.
        if (request.stream.service === 'who-is') {
          discover(request);
        }
        events.add(now + timing.turnaroundMs, 3, send);
      });
    }
    events.add(now + (arc ? timing.turnaroundMs : Math.max(timing.turnaroundMs, input.tokenUseDelayMs)), 3, send);
  }
  if (managers.length && (streams.length || arc)) events.add(0, 3, () => visit(0));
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
      meanWaitMs: stat.completed > 0 ? stat.waitSum / stat.completed : null,
      responses: { offered: stat.replyOffered, sent: stat.replySent, rejected: stat.replyRejected, waiting: stat.replyWaiting }, linkTimeouts: stat.linkTimeouts, packetsSent: stat.packetsSent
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
    protocol: input.protocol ?? 'mstp',
    retryAttempts,
    backoff: { suppressed: [...backoffCounts.values()].reduce((sum, c) => sum + c.suppressed, 0),
      activations: [...backoffCounts.values()].reduce((sum, c) => sum + c.activations, 0), destinations: [...backoffCounts.values()] },
    freshness: freshness.map(({ updates, ...target }) => ({ ...target, ...summarizeRefreshes(updates, sampleMs) })),
    rotation: { samples: rotations.length, meanMs: rotations.length ? rotations.reduce((s, v) => s + v, 0) / rotations.length : null, maxMs: rotations.length ? Math.max(...rotations) : null },
    reconfiguration: { events: arc ? input.arc156!.reconfigurations.filter(e => e.startSeconds * 1000 < sampleMs).length : 0,
      downtimeMs: blackouts.reduce((sum, w) => sum + Math.max(0, Math.min(sampleMs, w.end) - Math.min(sampleMs, w.start)), 0) },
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
