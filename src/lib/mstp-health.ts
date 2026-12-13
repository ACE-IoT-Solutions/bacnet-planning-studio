import type { simulateMstpQueue } from './mstp-queue';
import type { MstpThroughputInput } from './mstp-throughput';
export type MetricTone = 'neutral' | 'good' | 'warning' | 'bad';
export function mstpHealth(queue: ReturnType<typeof simulateMstpQueue>, input: MstpThroughputInput) {
  const requests = queue.scheduled;
  const failed = requests.rejected + requests.timedOut;
  const resolved = requests.completed + failed;
  const activeSources = Math.max(1, input.devices.filter(d => d.role === 'poller').length);
  const tone: MetricTone = requests.offered === 0 ? 'neutral' : failed > 0 ? 'bad' : requests.pending > activeSources ? 'warning' : 'good';
  const status = tone === 'neutral' ? 'No requests in sample' : tone === 'bad' ? 'Requests lost or expired' : tone === 'warning' ? 'Backlog remains' : 'No request losses observed';
  const deadlineNear = input.timeoutScope !== 'reply' && (requests.meanLatencyMs ?? 0) >= (input.timeoutMs ?? 3000) * .8;
  const latencyTone: MetricTone = requests.meanLatencyMs === null ? 'neutral' : queue.timedOut > 0 || deadlineNear ? 'warning' : 'neutral';
  const peak = Math.max(0, ...queue.devices.map(d => d.peakDepth));
  const queueTone: MetricTone = queue.rejected > 0 ? 'bad' : peak >= (input.queueDepth ?? 100) ? 'warning' : queue.offered > 0 ? 'good' : 'neutral';
  const wirePercent = queue.sampleSeconds > 0 ? queue.wireBusyMs / (queue.sampleSeconds * 10) : 0;
  const discoveryFailed = queue.discovery.rejected + queue.discovery.timedOut;
  const replyRejected = queue.devices.reduce((s, d) => s + d.responses.rejected, 0);
  return { tone, status, overallTone: discoveryFailed > 0 || replyRejected > 0 ? 'bad' as MetricTone : tone,
    overallStatus: replyRejected > 0 ? 'Response queue overflow observed' : discoveryFailed > 0 ? 'Discovery I-Am work lost or expired' : status, failed, successPercent: resolved > 0 ? requests.completed / resolved * 100 : null,
    latencyTone, latencyStatus: queue.timedOut > 0 ? 'Expired requests excluded' : deadlineNear ? 'Mean ≥80% of deadline' : 'Successful requests only',
    peak, queueTone, wirePercent, wireTone: (wirePercent >= 90 ? 'warning' : 'neutral') as MetricTone };
}
