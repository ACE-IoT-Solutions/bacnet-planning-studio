import { calculateMstpThroughput } from './mstp-throughput';
import { mstpFlow } from './mstp-flow';
import { MSTP_SERVICES } from './mstp-schedulers';
import type { MstpConfig } from './mstp-config';
import type { MstpDiagramImage } from './mstp-diagram-image';

/** Pair a full-size capture of the current chart with paginated, themed report details. */
export async function createMstpPdf(config: MstpConfig, diagram: MstpDiagramImage) {
  const result = calculateMstpThroughput(config.input);
  if (!result.valid) throw new Error(result.errors.join(' '));
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const input = config.input, q = result.queue;
  const width = pdf.internal.pageSize.getWidth(), bottom = 790;
  let y = 48;
  const n = (value: number | null, digits = 2) => value === null ? 'N/A' : value.toLocaleString('en-US', { maximumFractionDigits: digits });
  // Built-in PDF fonts cannot encode arbitrary Unicode. Keep typography portable.
  const printable = (value: string) => value.replace(/[–—]/g, '-').replace(/→/g, 'to').replace(/[≥]/g, '>=').replace(/[≤]/g, '<=');
  function paint() { pdf.setFillColor(diagram.background); pdf.rect(0, 0, pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight(), 'F'); }
  function page() { pdf.addPage('a4', 'portrait'); paint(); y = 48; }
  paint();
  function line(value: string, size = 10, bold = false) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); pdf.setTextColor(diagram.text);
    const lines = pdf.splitTextToSize(printable(value), width - 80) as string[];
    for (const text of lines) { if (y + size + 4 > bottom) page(); pdf.text(text, 40, y + size); y += size + 5; }
  }
  function heading(value: string) { if (y > bottom - 65) page(); y += 12; line(value, 13, true); }
  const flow = mstpFlow(q, diagram.scope);
  const scopeLabel = diagram.scope === 'scheduled' ? 'Scheduled requests' : diagram.scope === 'discovery' ? 'Generated I-Am' : 'All work';
  if (flow.offered && !diagram.dataUrl) throw new Error('Render the current request-flow diagram before exporting.');
  // Use a drawing-sized page, like Diagram Builder exports, so detailed node
  // views retain their full height and labels instead of shrinking onto A4.
  const pointScale = Math.min(.75, 14000 / Math.max(diagram.width, diagram.height));
  const chartWidth = diagram.width * pointScale, chartHeight = diagram.height * pointScale;
  const pageWidth = Math.max(595.28, chartWidth + 80);
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(17);
  const titleLines = pdf.splitTextToSize(printable(config.title || 'MS/TP simulation'), pageWidth - 80) as string[];
  const headerExtra = (titleLines.length - 1) * 21;
  const pageHeight = chartHeight + 190 + headerExtra;
  pdf.deletePage(1);
  pdf.addPage([pageWidth, pageHeight], pageWidth >= pageHeight ? 'landscape' : 'portrait');
  paint();
  pdf.setTextColor(diagram.text); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(17);
  titleLines.forEach((text, i) => pdf.text(text, 40, 40 + i * 21));
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10);
  pdf.text(`Request outcomes | ${scopeLabel} | ${diagram.allNodes ? 'All configured nodes' : 'Representative groups'} | ${diagram.theme === 'dark' ? 'Dark' : 'Light / print'}`, 40, 61 + headerExtra);
  pdf.text(`Sample: ${n(q.sampleSeconds)} seconds. Counts describe the displayed simulation sample.`, 40, 78 + headerExtra);
  if (diagram.dataUrl) pdf.addImage(diagram.dataUrl, 'PNG', 40, 94 + headerExtra, chartWidth, chartHeight, undefined, 'FAST');
  else pdf.text('No work offered for this traffic selection in the sample.', 40, 120 + headerExtra);
  pdf.setFontSize(9); pdf.setTextColor(diagram.muted);
  pdf.text('Queue failures bypass dispatch; in-flight expiry does not interrupt physical traffic.', 40, pageHeight - 48);
  page();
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
  heading(`${scopeLabel}: diagram outcome counts`);
  for (const outcome of flow.outcomes) line(`${outcome.label}: ${outcome.count}`);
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
    pdf.setPage(i); pdf.setFontSize(8); pdf.setTextColor(diagram.muted);
    pdf.text(`BACnet Studio | MS/TP report | ${i} / ${pdf.getNumberOfPages()}`, 40, pdf.internal.pageSize.getHeight() - 18);
  }
  pdf.setProperties({ title: config.title || 'MS/TP simulation', author: 'ACE IoT', subject: 'MS/TP configuration and sampled simulation results' });
  return pdf;
}
