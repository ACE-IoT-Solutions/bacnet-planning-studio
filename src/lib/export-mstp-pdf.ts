import { calculateMstpThroughput } from './mstp-throughput';
import { mstpFlowGraph } from './mstp-flow';
import { MSTP_SERVICES } from './mstp-schedulers';
import type { MstpConfig } from './mstp-config';

/** Generate a paginated vector report from a frozen configuration, never the visible DOM. */
export async function createMstpPdf(config: MstpConfig) {
  const result = calculateMstpThroughput(config.input);
  if (!result.valid) throw new Error(result.errors.join(' '));
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const input = config.input, q = result.queue;
  const width = pdf.internal.pageSize.getWidth(), bottom = 790;
  let y = 48;
  const n = (value: number | null, digits = 2) => value === null ? 'N/A' : value.toLocaleString('en-US', { maximumFractionDigits: digits });
  // Built-in PDF fonts cannot encode arbitrary Unicode. Keep typography portable.
  const printable = (value: string) => value.replace(/[–—]/g, '-').replace(/→/g, 'to').replace(/[≥]/g, '>=').replace(/[≤]/g, '<=');
  function page() { pdf.addPage(); y = 48; }
  function line(value: string, size = 10, bold = false) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); pdf.setTextColor(30, 41, 59);
    const lines = pdf.splitTextToSize(printable(value), width - 80) as string[];
    for (const text of lines) { if (y + size + 4 > bottom) page(); pdf.text(text, 40, y); y += size + 5; }
  }
  function heading(value: string) { if (y > bottom - 65) page(); y += 12; line(value, 13, true); }
  line('BACnet Studio by ACE IoT', 11, true);
  line(config.title || 'MS/TP simulation', 20, true);
  line(`Generated ${new Date().toISOString()} | MS/TP planning report`, 9);
  line(`Sample: ${n(q.sampleSeconds)} seconds, initially empty. Estimate window: ${n(input.durationSeconds)} seconds.`, 10);
  line(q.eventLimitReached ? 'Sample shortened by the 200,000-event budget; sustained behavior may differ.' : q.projected ? 'Longer-window totals project the sample completion rate.' : 'Counts below describe this sample.');
  const failed = q.scheduled.rejected + q.scheduled.timedOut;
  line(failed || q.discovery.rejected || q.discovery.timedOut ? 'STATUS: Work lost or expired. Inspect failures and successful-only latency together.' : q.pending ? 'STATUS: Pending work remains at the sample boundary.' : 'STATUS: No losses observed in this sample.', 10, true);
  heading('Scheduled request results');
  line(`${n(q.scheduled.completedPerSecond)} completed/sec | ${n(result.scheduledOffered)} planned/sec | ${n(q.scheduled.completedPerSecond * input.durationSeconds, 0)} projected completions`);
  line(`${q.scheduled.offered} offered = ${q.scheduled.completed} completed + ${q.scheduled.rejected} rejected + ${q.scheduled.timedOut} expired + ${q.scheduled.pending} pending`);
  line(`Successful mean latency: ${n(q.scheduled.meanLatencyMs)} ms; queue wait: ${n(q.scheduled.meanWaitMs)} ms. Failed/pending work excluded.`);
  line(`Physical APDUs/sec: ${n(q.dataFrames / q.sampleSeconds)}; wire occupancy: ${n(q.wireBusyMs / (q.sampleSeconds * 10))}%. Late frames count as traffic.`);
  page(); heading('All-work flow: sources, queues, destinations, outcomes');
  line('Includes scheduled requests and generated I-Am. Representative device groups; routers shown individually.', 9);
  const graph = mstpFlowGraph(q, input, 'all');
  if (graph.total) {
    const origin = y + 12, scale = Math.min((width - 80) / graph.width, 560 / graph.height);
    const X = (x: number) => 40 + x * scale, Y = (v: number) => origin + v * scale;
    const colors: Record<string, string> = { good: '#166534', bad: '#b91c1c', warning: '#a16207', neutral: '#1446a0' };
    for (const f of graph.links) {
      const { sy, ty, sx, tx, height: h } = f, cx = (sx + tx) / 2;
      pdf.setFillColor(colors[f.tone]!);
      pdf.path([
        { op: 'm', c: [X(sx), Y(sy)] },
        { op: 'c', c: [X(cx), Y(sy), X(cx), Y(ty), X(tx), Y(ty)] },
        { op: 'l', c: [X(tx), Y(ty + h)] },
        { op: 'c', c: [X(cx), Y(ty + h), X(cx), Y(sy + h), X(sx), Y(sy + h)] },
        { op: 'h', c: [] }
      ]).fill();
    }
    for (const node of graph.nodes) {
      pdf.setFillColor(colors[node.tone]!); pdf.rect(X(node.x), Y(node.y), 14 * scale, node.height * scale, 'F');
      pdf.setFontSize(Math.max(4, 12 * scale)); pdf.setTextColor(30, 41, 59);
      const name = node.label.length > 29 ? `${node.label.slice(0, 26)}...` : node.label;
      pdf.text(printable(`${name}: ${node.count}`), X(node.x), Y(node.y - 8));
    }
    pdf.setFontSize(8);
    ['Sources', 'Source queues', 'Dispatch / destination', 'Outcomes'].forEach((label, i) => pdf.text(label, X([24, 300, 590, 890][i]!), Y(24)));
    y = origin + graph.height * scale + 20;
    line('Queue-node counts are arrivals, including rejected work. Queue-full rejections and queued expiry branch at the source queue. In-flight expiry branches after dispatch; it cannot interrupt physical traffic.', 9);
  } else line('No work offered in this sample.');
  line(`Generated I-Am: ${q.discovery.sent}/${q.discovery.expected} physically sent/expected; ${q.discovery.rejected} rejected, ${q.discovery.timedOut} expired, ${q.discovery.pending} pending.`, 9);
  page(); heading('Trunk and queue configuration');
  line(`${input.baudRate} baud | Max Master ${input.maxMaster} | default Max Info Frames ${input.maxInfoFrames} | ${input.devices.length} stations`);
  line(`Queue limit ${input.queueDepth ?? 100} waiting/station; timeout ${input.timeoutMs ?? 3000} ms (${input.timeoutScope ?? 'transaction'} scope).`);
  line(`NPDU ${input.npduBytes} bytes; processing ${input.replyDelayMs} ms; token-use ${input.tokenUseDelayMs} ms; PFM timeout ${input.usageTimeoutMs} ms.`);
  heading('Request schedulers');
  if (!input.schedulers.length) line('None.');
  for (const s of input.schedulers) {
    const source = input.devices.find(d => d.id === s.sourceId);
    const target = input.devices.find(d => d.mac === s.targetMac);
    const stats = q.schedulers.find(d => d.id === String(s.id));
    heading(`${s.name || 'Unnamed scheduler'} (${s.enabled ? 'enabled' : 'disabled'})`);
    line(`${MSTP_SERVICES[s.service].label} | source ${s.sourceEndpoint === 'external' ? 'externally routed via ' : ''}${source?.name ?? 'unavailable'} (MAC ${source?.mac ?? '?'})`);
    line(`Destination: ${s.service === 'who-is' ? 'global broadcast, MAC 255' : s.targetMode === 'all' ? 'all other stations' : `${s.targetMode === 'external' ? 'externally routed via ' : ''}${target?.name ?? 'unavailable'} (MAC ${s.targetMac})`}`);
    line(`Interval ${s.intervalSeconds}s ${s.service === 'who-is' ? 'per broadcast' : 'per target'}; start ${s.startSeconds}s; runs ${s.runs ?? 'continuous'}; APDU ${s.requestBytes}/${s.responseBytes} request/response bytes.`);
    if (s.sourceEndpoint === 'external' || s.targetMode === 'external') line(`Routed NPDU estimate ${s.routedNpduBytes ?? 12} bytes; external reply delay ${s.targetMode === 'external' ? s.externalReplyDelayMs ?? 10 : 0} ms.`);
    if (stats && s.service === 'who-is') line(`I-Am: ${stats.discovery.sent}/${stats.discovery.expected} sent/expected; ${stats.discovery.rejected} rejected; ${stats.discovery.timedOut} expired; ${stats.discovery.pending} pending.`);
    if (stats) line(`Sample: ${stats.offered} offered, ${stats.completed} completed, ${stats.rejected} rejected, ${stats.expiredWaiting} expired queued, ${stats.expiredInFlight} expired in flight, ${stats.pending} pending. Successful mean ${n(stats.meanLatencyMs)} ms; wait ${n(stats.meanWaitMs)} ms.`);
  }
  heading('Devices and router load');
  for (const d of input.devices) {
    const stats = q.devices.find(s => s.id === d.id)!;
    line(`${d.name} | MAC ${d.mac} | ${d.kind ?? 'device'} | ${d.role} | Info Frames ${d.maxInfoFrames ?? `default (${input.maxInfoFrames})`}`, 10, true);
    line(`Work: ${stats.completed}/${stats.offered} completed/offered; ${stats.rejected} rejected; ${stats.timedOut} expired. Waiting ${stats.waiting}, peak ${stats.peakDepth}, mean ${n(stats.meanDepth)}; mean latency ${n(stats.meanLatencyMs)} ms; I-Am sent ${stats.iamSent}.`, 9);
    if (d.kind === 'router') line(`External ingress ${stats.router.ingressCompleted}/${stats.router.ingressOffered} completed/offered; egress ${stats.router.egressForwarded} forwarded; forwarding in flight ${stats.router.forwardingInFlight}, peak ${stats.router.peakForwarding}, mean ${n(stats.router.meanForwarding)}.`, 9);
    y += 5;
  }
  heading('Model limits and interpretation');
  line('Planning estimates, not a hardware measurement. Max Info Frames limits initiated traffic on each token visit. Immediate confirmed replies bypass the responder queue and token budget. Who-Is completes when sent; each other token holder queues its own I-Am. Non-token responders require a discovery proxy, which is not modeled.');
  line('Queue limits exclude in-flight work. Whole-transaction deadlines include queue wait; reply-only deadlines begin after the last request bit. Expiry cannot interrupt bytes or external forwarding already in progress. Each work item has one outcome; wire frames are counted independently.');
  line('Includes 8N1 framing, data/token overhead, turnaround, and amortized PFM scans. APDU and routed NPDU sizes are editable estimates. Segmentation, retries, CRC faults, lost tokens, proxy discovery, Reply Postponed, external bandwidth and concurrency are excluded. External reply processing is constrained to the immediate-reply model.');
  line('Download the companion JSON configuration to restore and recompute the simulation. PDF results are a snapshot; future simulator versions may change estimates.');
  for (let i = 1; i <= pdf.getNumberOfPages(); i++) {
    pdf.setPage(i); pdf.setFontSize(8); pdf.setTextColor(71, 85, 105);
    pdf.text(`BACnet Studio | MS/TP report | ${i} / ${pdf.getNumberOfPages()}`, 40, 823);
  }
  pdf.setProperties({ title: config.title || 'MS/TP simulation', author: 'ACE IoT', subject: 'MS/TP configuration and sampled simulation results' });
  return pdf;
}
