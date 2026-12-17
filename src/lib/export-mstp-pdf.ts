import { mstpWorkloadGroups, mstpWorkloadSummary } from './mstp-workload-groups';
import { calculateMstpThroughput } from './mstp-throughput';
import { mstpFlow } from './mstp-flow';
import { MSTP_SERVICES } from './mstp-schedulers';
import type { MstpConfig } from './mstp-config';
import type { MstpDiagramImage } from './mstp-diagram-image';
import { responseTiming, timingStatistics } from './device-timing';

/** Pair a full-size capture of the current chart with paginated, themed report details. */
export async function createMstpPdf(config: MstpConfig, diagram: MstpDiagramImage) {
  const result = calculateMstpThroughput(config.input);
  if (!result.valid) throw new Error(result.errors.join(' '));
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const input = config.input, q = result.queue;
  const arc = input.protocol === 'arc156', protocol = arc ? 'ARC156' : 'MS/TP';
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
  pdf.text(`Request outcomes | ${scopeLabel} | ${diagram.allNodes ? 'Individual active nodes' : 'Representative groups'}${diagram.sourceDetail === 'external' ? ' | External request sources' : ''} | ${diagram.theme === 'dark' ? 'Dark' : 'Light / print'}`, 40, 61 + headerExtra);
  pdf.text(`Sample: ${n(q.sampleSeconds)} seconds. Counts describe the displayed simulation sample.`, 40, 78 + headerExtra);
  if (diagram.dataUrl) pdf.addImage(diagram.dataUrl, 'PNG', 40, 94 + headerExtra, chartWidth, chartHeight, undefined, 'FAST');
  else pdf.text('No work offered for this traffic selection in the sample.', 40, 120 + headerExtra);
  pdf.setFontSize(9); pdf.setTextColor(diagram.muted);
  pdf.text('Queue failures bypass dispatch; in-flight expiry does not interrupt physical traffic.', 40, pageHeight - 48);
  page();
  line('BACnet Studio by ACE IoT', 11, true);
  line(config.title || 'MS/TP simulation', 20, true);
  line(`Generated ${new Date().toISOString()} | ${protocol} planning report`, 9);
  line(`Sample: ${n(q.sampleSeconds)} seconds, initially empty. Estimate window: ${n(input.durationSeconds)} seconds.`, 10);
  line(q.eventLimitReached ? 'Sample shortened by the 200,000-event budget; sustained behavior may differ.' : q.projected ? 'Longer-window totals project the sample completion rate.' : 'Counts below describe this sample.');
  const failed = q.scheduled.rejected + q.scheduled.timedOut;
  line(failed || q.discovery.rejected || q.discovery.timedOut ? 'STATUS: Work lost or expired. Inspect failures and successful-only latency together.' : q.pending ? 'STATUS: Pending work remains at the sample boundary.' : 'STATUS: No losses observed in this sample.', 10, true);
  heading('Scheduled request results');
  line(`Requester backoff: ${q.backoff.suppressed} scheduled polls skipped before queue admission; ${q.backoff.activations} cooldowns. Skipped polls are excluded from offered/outcome counts and the diagram; configured demand includes them.`);
  line(`${n(q.scheduled.completedPerSecond)} completed/sec | ${n(result.scheduledOffered)} planned/sec | ${n(q.scheduled.completedPerSecond * input.durationSeconds, 0)} projected completions`);
  line(`${q.scheduled.offered} offered = ${q.scheduled.completed} completed + ${q.scheduled.rejected} rejected + ${q.scheduled.timedOut} expired + ${q.scheduled.pending} pending`);
  line(`Successful mean latency: ${n(q.scheduled.meanLatencyMs)} ms; queue wait: ${n(q.scheduled.meanWaitMs)} ms. Failed/pending work excluded.`);
  line(`Physical APDUs/sec: ${n(q.dataFrames / q.sampleSeconds)}; wire occupancy: ${n(q.wireBusyMs / (q.sampleSeconds * 10))}%. Late frames count as traffic.`);
  heading(`${scopeLabel}: diagram outcome counts`);
  for (const outcome of flow.outcomes) line(`${outcome.label}: ${outcome.count}`);
  page(); heading('Trunk and queue configuration');
  line(arc ? `${input.baudRate} bits/sec | one data packet per token | ${input.devices.length} stations` : `${input.baudRate} baud | Max Master ${input.maxMaster} | default Max Info Frames ${input.maxInfoFrames} | ${input.devices.length} stations`);
  line(`Queue limit ${input.queueDepth ?? 100} waiting/station; timeout ${input.timeoutMs ?? 3000} ms (${input.timeoutScope ?? 'transaction'} scope).`);
  line(`Retries per in-flight timeout: ${input.retryCount ?? 0}; outstanding confirmed requests/source: ${input.maxOutstanding || 'unlimited'}. ${q.retryAttempts} retry attempts included in offered/outcome totals.`);
  const offline = input.devices.filter(d => d.offline);
  if (offline.length) {
    heading(`Offline comparison: ${offline.length} station(s)`);
    line(`Offline throughout sample: ${offline.map(d => `${d.name} (MAC ${d.mac})`).join(', ')}.`);
    const baseline = calculateMstpThroughput({ ...input, devices: input.devices.map(d => ({ ...d, offline: false })) });
    if (baseline.valid) {
      const healthy = (r: typeof q.freshness[number]) => input.devices.some(d => d.mac === r.targetMac && !d.offline) && input.devices.some(d => d.id === r.sourceId && !d.offline);
      for (const [label, sample] of [['All online', baseline.queue], [`${offline.length} offline`, q]] as const) {
        const rows = sample.freshness.filter(healthy);
        const worst = (field: 'meanAgeMs' | 'p95AgeMs' | 'maxAgeMs') => rows.reduce<number | null>((max, r) => r[field] === null ? max : Math.max(max ?? 0, r[field]!), null);
        line(`${label}: ${n(sample.sampleSeconds)}s sample; worst healthy read mean/p95/max refresh age ${n(worst('meanAgeMs'))}/${n(worst('p95AgeMs'))}/${n(worst('maxAgeMs'))} ms; ${rows.filter(r => !r.updates).length}/${rows.length} streams never refreshed.`);
      }
      if (q.eventLimitReached || baseline.queue.eventLimitReached) line('An event limit shortened a sample. Compare sample lengths before interpreting the comparison.');
    }
    line('Refresh age is elapsed time since a successful read completion; initial cache state is unknown. Ages exclude time before the first update. Never-refreshed streams have no age estimate. Read streams remain separate; writes and discovery do not refresh values.');
    line('Offline nodes do not use the token or answer. Remaining ring modeled after recovery; initial token-loss recovery and vendor polling algorithms are excluded. Requester cooldown policies are configurable.');
  }
  line(`NPDU ${input.npduBytes} bytes; default processing ${input.replyDelayMs} ms.`);
  if (arc) {
    line(`ARC156 turnaround ${input.arc156!.turnaroundMs} ms; link timeout ${input.arc156!.linkTimeoutMs} ms; unresponsive recipient every ${input.arc156!.unresponsiveEvery || 'none'} directed packets.`);
    line(`Observed rotation mean ${n(q.rotation.meanMs)} ms, maximum ${n(q.rotation.maxMs)} ms; ${q.reconfiguration.events} reconfiguration events, ${n(q.reconfiguration.downtimeMs / 1000)} seconds scheduled outage. Rotation includes outages.`);
    for (const e of input.arc156!.reconfigurations) line(`Reconfiguration at ${e.startSeconds}s for ${e.durationSeconds}s: ${e.reason}`, 9);
  } else line(`Token-use ${input.tokenUseDelayMs} ms; PFM timeout ${input.usageTimeoutMs} ms; reply-start link timeout ${input.replyStartTimeoutMs ?? 255} ms.`);
  heading('Request schedulers');
  if (!input.schedulers.length) line('None.');
  const workloadGroups = mstpWorkloadGroups(input.schedulers);
  const reportedGroups = new Set<string>();
  for (const s of input.schedulers) {
    if (s.captureGroup) {
      if (reportedGroups.has(s.captureGroup)) continue;
      reportedGroups.add(s.captureGroup);
      const group = workloadGroups.find(g => g.grouped && g.name === s.captureGroup)!;
      const summary = mstpWorkloadSummary(group, input.devices, input.durationSeconds);
      const ids = new Set(group.members.map(m => String(m.id)));
      const results = q.schedulers.filter(r => ids.has(r.id));
      const sum = (field: 'offered' | 'completed' | 'rejected' | 'timedOut' | 'pending') => results.reduce((n, r) => n + r[field], 0);
      heading(group.name.replace(/→/g, 'to'));
      line(`${group.members.length} detailed schedules; ${summary.sources} source station(s); ${summary.destinations} destination(s); ${summary.enabled} enabled. Planned ${n(summary.requestsPerSecond)} requests/sec.`, 9);
      line(`APDU sizes ${summary.requestBytes}/${summary.responseBytes} bytes request/reply. Each schedule retains its own queue, timing, endpoints, reply mode and discovery scope.`, 9);
      if (s.service === 'who-is') line(`Discovery I-Am: ${results.reduce((n, r) => n + r.discovery.sent, 0)}/${results.reduce((n, r) => n + r.discovery.expected, 0)} sent/expected; ${results.reduce((n, r) => n + r.discovery.rejected, 0)} rejected; ${results.reduce((n, r) => n + r.discovery.timedOut, 0)} expired.`, 9);
      line(`Sample: ${sum('offered')} offered, ${sum('completed')} completed, ${sum('rejected')} rejected, ${sum('timedOut')} expired, ${sum('pending')} pending.`, 9);
      continue;
    }
    const source = input.devices.find(d => d.id === s.sourceId);
    const target = input.devices.find(d => d.mac === s.targetMac);
    const stats = q.schedulers.find(d => d.id === String(s.id));
    heading(`${s.name || 'Unnamed scheduler'} (${s.enabled ? 'enabled' : 'disabled'})`);
    if (s.sourceEndpoint === 'external') line(`External client: ${s.externalSourceLabel?.trim() || 'unspecified'}.`);
    line(`${MSTP_SERVICES[s.service].label} | source ${s.sourceEndpoint === 'external' ? 'externally routed via ' : ''}${source?.name ?? 'unavailable'} (MAC ${source?.mac ?? '?'})`);
    line(`Destination: ${s.service === 'who-is' ? `global broadcast, MAC ${arc ? 0 : 255}` : s.targetMode === 'all' ? 'all other stations' : `${s.targetMode === 'external' ? 'externally routed via ' : ''}${target?.name ?? 'unavailable'} (MAC ${s.targetMac})`}`);
    line(`Interval ${s.intervalSeconds}s ${s.service === 'who-is' ? 'per broadcast' : 'per target'}; start ${s.startSeconds}s; runs ${s.runs ?? 'continuous'}; APDU ${s.requestBytes}/${s.responseBytes} request/response bytes.`);
    if (s.service !== 'who-is') line(`Reply mode: ${arc || s.replyMode === 'postponed' ? 'recipient token queue' : 'immediate'}.`);
    if (s.service === 'who-is' && s.whoIsReplyMacs !== undefined) line(`Discovery responder MACs: ${s.whoIsReplyMacs.join(', ') || 'none known/matching'}.`);
    if (s.sourceEndpoint === 'external' || s.targetMode === 'external') line(`Routed NPDU estimate ${s.routedNpduBytes ?? 12} bytes; external reply delay ${s.targetMode === 'external' ? s.externalReplyDelayMs ?? 10 : 0} ms.`);
    if (stats && s.service === 'who-is') line(`I-Am: ${stats.discovery.sent}/${stats.discovery.expected} sent/expected; ${stats.discovery.rejected} rejected; ${stats.discovery.timedOut} expired; ${stats.discovery.pending} pending.`);
    if (stats) line(`Sample: ${stats.offered} offered, ${stats.completed} completed, ${stats.rejected} rejected, ${stats.expiredWaiting} expired queued, ${stats.expiredInFlight} expired in flight, ${stats.pending} pending. Successful mean ${n(stats.meanLatencyMs)} ms; wait ${n(stats.meanWaitMs)} ms.`);
  }
  heading('Devices and router load');
  for (const d of input.devices) {
    const stats = q.devices.find(s => s.id === d.id)!;
    line(`${d.name} | MAC ${d.mac} | ${d.offline ? 'OFFLINE' : 'online'} | ${d.kind ?? 'device'} | ${d.role} | Info Frames ${arc ? '1 (fixed)' : d.maxInfoFrames ?? `default (${input.maxInfoFrames})`}`, 10, true);
    line(`Work: ${stats.completed}/${stats.offered} completed/offered; ${stats.rejected} rejected; ${stats.timedOut} expired. Waiting ${stats.waiting}, peak ${stats.peakDepth}, mean ${n(stats.meanDepth)}; mean latency ${n(stats.meanLatencyMs)} ms; I-Am sent ${stats.iamSent}.`, 9);
    if (d.kind === 'router') line(`External ingress ${stats.router.ingressCompleted}/${stats.router.ingressOffered} completed/offered; egress ${stats.router.egressForwarded} forwarded; forwarding in flight ${stats.router.forwardingInFlight}, peak ${stats.router.peakForwarding}, mean ${n(stats.router.meanForwarding)}.`, 9);
    line(`Own-request backoff: ${d.backoffMode === 'fixed' ? `${d.backoffSeconds ?? 30}s cooldown after ${d.backoffFailureThreshold ?? 1} failed retry cycle(s), per destination` : 'none (worst case)'}. Does not apply to forwarded external requests.`, 9);
    const p = input.deviceProfiles?.find(p => p.id === d.profileId);
    const rp = responseTiming(input, d, 'read-property'), rpm = responseTiming(input, d, 'read-property-multiple');
    line(`Timing: ${p ? `${p.vendor} ${p.model}` : 'unassigned / default'}; ${d.timingStatistic ?? 'reported'}; ReadProperty ${n(rp.delayMs)} ms${rp.fallback ? ' (trunk default)' : ''}; RPM ${n(rpm.delayMs)} ms${rpm.fallback ? ' (trunk default)' : ''}${d.responseDelayMs === null || d.responseDelayMs === undefined ? '' : '; manual override'}.`, 9);
    if (arc || stats.responses.offered > 0) line(`Response packets: ${stats.responses.offered} queued/offered, ${stats.responses.sent} sent, ${stats.responses.rejected} queue rejected, ${stats.responses.waiting} waiting. Link timeouts: ${stats.linkTimeouts}.`, 9);
    y += 5;
  }
  const usedProfiles = input.deviceProfiles?.filter(p => input.devices.some(d => d.profileId === p.id)) ?? [];
  if (usedProfiles.length) heading('Device timing evidence');
  for (const p of usedProfiles) {
    heading(`${p.vendor} - ${p.model}`); line(p.notes, 9); line(`Product source: ${p.source}`, 9);
    if (!p.records.length) line('No verified service timing; the trunk processing default applies.', 9);
    for (const r of p.records) {
      const values = timingStatistics(r);
      line(`${r.service} / ${r.protocol}: ${r.evidence}, ${r.basis}. Reported ${n(r.valueMs)} ms; ${values.count} samples; min ${n(values.minimum)}, max ${n(values.maximum)}, mean ${n(values.mean)}, median ${n(values.median)} ms.`, 9);
      line(`Firmware/scope: ${r.firmware || 'unreported'}; date: ${r.sampleDate || 'unreported'}. ${r.notes}`, 9); line(`Evidence: ${r.source || 'none'}`, 9);
    }
  }
  if (config.capture) { heading('Capture baseline'); line(`${config.capture.filename}: ${n(config.capture.durationSeconds)} seconds, ${config.capture.validFrames} valid frames, ${config.capture.workloads.length} detailed capture patterns. Decoder ${config.capture.decoder} ${config.capture.decoderVersion}.`, 9); line(`SHA-256: ${config.capture.sha256}`, 9); for (const warning of config.capture.warnings) line(warning, 9); }
  heading('Model limits and interpretation');
  line(arc ? 'ARC156: one packet per token visit. Confirmed replies queue at their responder and consume its token visit; application processing does not hold the token. Reply queue overflow leaves the initiator awaiting its application deadline. ARCNET link acknowledgments are not BACnet application replies. Scheduled reconfigurations pause dispatch at the next safe boundary, while arrivals/deadlines continue; membership stays fixed. Link-timer presets are scaled generic ARCNET approximations, not ALC implementation guarantees.' : 'Planning estimates, not a hardware measurement. Max Info Frames limits initiated traffic on each token visit. Immediate confirmed replies bypass the responder queue and token budget. Postponed replies queue at the responder and use its token allowance. Who-Is completes when sent; selected responders (by default every other token holder) queue their own I-Am. Non-token responders require a discovery proxy, which is not modeled.');
  line('Queue limits exclude in-flight work. Whole-transaction deadlines include queue wait; reply-only deadlines begin after the last request bit. Expiry cannot interrupt bytes or external forwarding already in progress. Each work item has one outcome; wire frames are counted independently.');
  line(`${arc ? 'Includes 11-bit information symbols, control exchanges and one-packet token visits; no PFM scans.' : 'Includes 8N1 framing, data/token overhead, turnaround, and amortized PFM scans.'} APDU and routed NPDU sizes are editable estimates. Segmentation, electrical faults, initial token-loss recovery, exact reconfiguration bursts, proxy discovery and external bandwidth are excluded. Retries and outstanding confirmed-request limits are configurable per physical source. Mean/median require samples of an applicable processing record; reference-only packet timestamps cannot silently become processing latency.`);
  line('Download the companion JSON configuration to restore and recompute the simulation. PDF results are a snapshot; future simulator versions may change estimates.');
  for (let i = 1; i <= pdf.getNumberOfPages(); i++) {
    pdf.setPage(i); pdf.setFontSize(8); pdf.setTextColor(diagram.muted);
    pdf.text(`BACnet Studio | ${protocol} report | ${i} / ${pdf.getNumberOfPages()}`, 40, pdf.internal.pageSize.getHeight() - 18);
  }
  pdf.setProperties({ title: config.title || `${protocol} simulation`, author: 'ACE IoT', subject: `${protocol} configuration and sampled simulation results` });
  return pdf;
}
