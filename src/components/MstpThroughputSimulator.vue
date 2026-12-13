<template>
  <section class="mstp-calculator glass-card" aria-labelledby="mstp-throughput-title">
    <div class="mstp-heading">
      <div><p class="eyebrow">MS/TP CAPACITY PLANNING</p><h2 id="mstp-throughput-title">APDU throughput simulator</h2>
        <p class="field-hint">Tune the trunk, assign device behavior, and estimate how much polling traffic it can carry.</p></div>
      <label>Scenario<select v-model="preset" @change="loadPreset"><option v-if="preset === 'custom'" value="custom" disabled>Restored configuration</option><option value="supervisor">Supervisor: 1 request/sec per device</option><option value="distributed">Every device polls</option><option value="sparse">Sparse MACs, busy supervisor</option><option value="quiet">All devices listening</option></select></label>
    </div>

    <PdfExportDialog id="mstp-pdf-export" ref="pdfDialog" v-model:theme="pdfTheme" dark-description="Matches the simulator flow diagram" @export="exportPdf"><p class="field-hint">Exports the current traffic selection and node detail, including the full diagram height.</p></PdfExportDialog>
    <div class="mstp-file-actions">
      <label>Simulation name<input v-model="simulationTitle" maxlength="160" aria-label="Simulation name"></label>
      <AppButton :disabled="!result.valid" @click="saveConfig">Save configuration</AppButton>
      <AppButton :disabled="loadingConfig" @click="configFile?.click()">{{ loadingConfig ? 'Restoring…' : 'Restore configuration' }}</AppButton>
      <AppButton :disabled="!result.valid || exportingPdf" @click="pdfDialog?.open()">{{ exportingPdf ? 'Building PDF…' : 'Export PDF' }}</AppButton>
      <input ref="configFile" type="file" class="sr-only" tabindex="-1" accept="application/json,.json" aria-label="Restore MS/TP configuration file" @change="restoreConfig">
    </div>
    <p v-if="fileNotice" :role="fileError ? 'alert' : 'status'" :class="{ 'mstp-file-error': fileError }">{{ fileNotice }}</p>

    <div class="mstp-settings">
      <fieldset><legend>Trunk & token</legend><div class="mstp-fields">
        <label>Baud rate<select v-model.number="settings.baudRate"><option v-for="rate in baudRates" :key="rate" :value="rate">{{ rate.toLocaleString() }} bps</option></select></label>
        <label>Max Master<input v-model.number="settings.maxMaster" type="number" min="0" max="127"></label>
        <label>Default Max Info Frames<input v-model.number="settings.maxInfoFrames" type="number" min="1" max="255"></label>
        <label>Device count (including routers)<input :value="devices.length" aria-label="Device count" type="number" min="1" max="128" @change="resizeDevices"></label>
      </div></fieldset>
      <fieldset><legend>Application traffic</legend><div class="mstp-fields">
        <label>Estimate window (seconds)<input v-model.number="settings.durationSeconds" type="number" min="1" max="86400"></label>
        <label>Queue depth / device<input v-model.number="settings.queueDepth" aria-label="Queue depth per device" type="number" min="1" max="1000"></label>
        <label>Transaction timeout (ms)<input v-model.number="settings.timeoutMs" aria-label="Transaction timeout" type="number" min="1" max="60000" ></label>
        <label>Timeout scope<select v-model="settings.timeoutScope" aria-label="Timeout scope"><option value="transaction">Whole transaction, including queue wait</option><option value="reply">Reply wait after request transmission</option></select></label>
      </div></fieldset>
    </div>
    <details class="mstp-advanced"><summary>Advanced timing & encapsulation</summary><div class="mstp-fields">
      <label>NPDU header (bytes)<input v-model.number="settings.npduBytes" type="number" min="2" max="50"></label>
      <label>Reply / I-Am processing delay (ms)<input v-model.number="settings.replyDelayMs" type="number" min="0" max="250" step="0.1" ></label>
      <label>Token-use delay (ms)<input v-model.number="settings.tokenUseDelayMs" type="number" min="0" max="15" step="0.1"></label>
      <label>PFM timeout (ms)<input v-model.number="settings.usageTimeoutMs" type="number" min="20" max="100"></label>
    </div></details>

    <div v-if="!result.valid" class="mstp-errors" role="alert"><strong>Check the configuration</strong><ul><li v-for="error in result.errors" :key="error">{{ error }}</li></ul></div>
    <div v-else class="mstp-results" aria-live="polite">
      <p class="mstp-status" :data-tone="health!.overallTone">{{ health!.overallStatus }}. All statistics describe the sample below.</p>
      <div class="mstp-metrics">
        <MstpMetric label="Completed requests / sec" :value="number(result.queue.scheduled.completedPerSecond)" :tone="health!.tone" :status="health!.status" :hint="`${number(result.scheduledOffered)} planned / sec · ${number(result.queue.scheduled.completedPerSecond * settings.durationSeconds, 0)} projected in ${settings.durationSeconds} sec`" test-id="completed-rate" />
        <MstpMetric label="Request success" :value="health!.successPercent === null ? '—' : `${number(health!.successPercent)}%`" :tone="health!.tone" status="Resolved requests" hint="Completed ÷ (completed + rejected + timed out); pending excluded" test-id="request-success" />
        <MstpMetric label="APDUs transmitted / sec" :value="number(result.queue.dataFrames / result.queue.sampleSeconds)" status="Traffic volume" hint="Includes requests, immediate replies, I-Am, and late replies" />
        <MstpMetric label="Wire occupancy" :value="`${number(health!.wirePercent)}%`" :tone="health!.wireTone" :status="health!.wirePercent >= 90 ? 'High occupancy (≥90%)' : 'Observed sample'" hint="Serialized frame bits, including token and maintenance traffic" />
        <MstpMetric label="Failed scheduled requests" :value="number(health!.failed, 0)" :tone="health!.failed > 0 ? 'bad' : result.queue.scheduled.offered > 0 ? 'good' : 'neutral'" :status="health!.failed > 0 ? 'Workload not being met' : 'None observed'" hint="Request queue rejections plus request timeouts" />
        <MstpMetric label="Average request latency" :value="latency(result.queue.scheduled.meanLatencyMs)" :tone="health!.latencyTone" :status="health!.latencyStatus" hint="Ready to completion; Who-Is ends when its broadcast is sent" test-id="mean-latency" />
        <MstpMetric label="Average request queue wait" :value="latency(result.queue.scheduled.meanWaitMs)" :tone="health!.latencyTone" :status="health!.latencyStatus" hint="Successful scheduled requests only; I-Am tracked separately" />
        <MstpMetric label="Queue-full rejections" :value="number(result.queue.rejected, 0)" :tone="result.queue.rejected > 0 ? 'bad' : result.queue.offered > 0 ? 'good' : 'neutral'" :status="result.queue.rejected > 0 ? 'Dropped work' : 'None observed'" hint="Includes generated I-Am; new work rejected when the source queue is full" test-id="queue-rejected" />
        <MstpMetric label="Timed-out work" :value="number(result.queue.timedOut, 0)" :tone="result.queue.timedOut > 0 ? 'bad' : result.queue.offered > 0 ? 'good' : 'neutral'" :status="result.queue.timedOut > 0 ? 'Expired work' : 'None observed'" hint="Includes generated I-Am; late replies still consume wire time" test-id="queue-timeouts" />
        <MstpMetric label="Peak queue / device" :value="`${health!.peak} / ${settings.queueDepth}`" :tone="health!.queueTone" :status="result.queue.rejected > 0 ? 'Queue overflow observed' : health!.peak >= settings.queueDepth ? 'Queue reached its limit' : 'Waiting queue headroom'" hint="Limit excludes in-flight work; applies to each device independently" test-id="queue-peak" />
        <MstpMetric label="Discovery I-Am sent" :value="`${result.queue.discovery.sent} / ${result.queue.discovery.expected}`" :tone="result.queue.discovery.rejected + result.queue.discovery.timedOut > 0 ? 'bad' : result.queue.discovery.sent < result.queue.discovery.expected ? 'warning' : 'neutral'" status="Generated discovery traffic" hint="Sent / expected after transmitted Who-Is broadcasts; may still be queued" test-id="discovery-sent" />
        <MstpMetric label="Pending work" :value="number(result.queue.pending, 0)" :tone="result.queue.pending > 0 ? 'warning' : 'neutral'" :status="result.queue.pending > 0 ? 'Still queued or in flight' : 'No unfinished work'" hint="Not counted as a timeout or failure before its deadline" />
      </div>
      <p class="field-hint">Queue sample: {{ number(result.queue.sampleSeconds) }} seconds · {{ result.queue.offered }} total work items = {{ result.queue.completed }} completed + {{ result.queue.rejected }} rejected + {{ result.queue.timedOut }} timed out + {{ result.queue.pending }} pending. Totals include automatic I-Am. {{ result.queue.projected ? 'Longer windows project the observed request completion rate.' : '' }} {{ result.queue.eventLimitReached ? 'Sample shortened by the event budget; it may not represent sustained behavior.' : '' }}</p>
      <MstpRequestFlow ref="requestFlow" :queue="result.queue" :input="{ ...settings, devices, schedulers }" />
      <details><summary>Unconstrained token-budget reference</summary><p class="field-hint">Estimated rotation {{ number(result.rotationMs) }} ms · {{ number(result.capacity) }} work items/sec with every participating sender continuously backlogged. Includes expected discovery fan-out and mixed frame sizes, but excludes queue limits and deadlines. This reference is not the successful request rate.</p></details>
    </div>
    <MstpSchedulerEditor :schedulers="schedulers" :devices="devices" :results="result.valid ? result.queue.schedulers : undefined" @add="addScheduler" @remove="removeScheduler" />

    <div class="mstp-device-heading"><div><h3>Devices & token budgets</h3><p class="field-hint">Listening token holders can answer reads and queue discovery I-Am. Non-token responders can answer directed reads but cannot originate I-Am without a proxy.</p></div>

    </div>
    <AppButton size="sm" :disabled="devices.length >= 128" @click="addRouter">Add router</AppButton>
    <p class="field-hint">Scroll the table horizontally to see all settings and statistics.</p>
    <div class="mstp-table-wrap" role="region" aria-label="MS/TP device settings and statistics" tabindex="0"><table class="mstp-device-table">
      <caption class="sr-only">MS/TP device configuration, successful throughput, average completion latency, and finite queue statistics</caption>
      <thead><tr><th>Device</th><th>MAC</th><th>Behavior</th><th>Planned work / sec</th><th>Info frames / token</th><th>Completed work / sec</th><th>Avg work latency*</th><th>Rejected / timed out</th><th>Queue now / peak</th></tr></thead>
      <tbody><tr v-for="(device, index) in devices" :key="device.id">
        <td><input v-model="device.name" :aria-label="`Device ${index + 1} name`"><select v-model="device.kind" :aria-label="`Device ${index + 1} kind`"><option value="device">Device</option><option value="router">Router</option></select><small v-if="result.valid" class="mstp-row-hint">Read replies: {{ number(incomingReplies.get(device.mac) ?? 0) }}/sec · I-Am: {{ queueDeviceResult(device.id)?.iamSent ?? 0 }}</small></td>
        <td><input v-model.number="device.mac" :aria-label="`Device ${index + 1} MAC`" type="number" min="0" :max="device.role === 'responder' ? 254 : 127"></td>
        <td><select v-model="device.role" :aria-label="`Device ${index + 1} behavior`"><option value="poller">Can initiate requests</option><option value="listener">Listening (token holder)</option><option value="responder">Responder (no token)</option></select></td>
        <td>{{ result.valid ? number(deviceResult(device.id)?.offered ?? 0) : '—' }}<small class="mstp-row-hint">Includes expected I-Am</small></td>
        <td><input :value="device.maxInfoFrames ?? ''" :placeholder="String(settings.maxInfoFrames)" :aria-label="`Device ${index + 1} Max Info Frames override`" type="number" min="1" max="255" :disabled="device.role === 'responder'" @input="setOverride(device, $event)"></td>
        <td class="mstp-completed" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ result.valid ? number(queueDeviceResult(device.id)?.completedPerSecond ?? 0) : '—' }}</td>
        <td class="mstp-device-latency" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ latency(queueDeviceResult(device.id)?.meanLatencyMs) }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.rejected ?? 0} / ${queueDeviceResult(device.id)?.timedOut ?? 0}` : '—' }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.waiting ?? 0} / ${queueDeviceResult(device.id)?.peakDepth ?? 0}` : '—' }}</td>
      </tr></tbody>
    </table></div>
    <p class="field-hint">Each initiated read uses one frame from the source’s token budget; its immediate reply bypasses the target’s queue and token budget. Who-Is and I-Am each consume one information frame on their respective senders. All schedulers and generated messages share the sender’s one FIFO queue. Device work/latency includes I-Am; scheduler request latency excludes it. Blank Info Frames uses the trunk default.</p>

    <section v-if="routers.length" class="router-loads" aria-label="Router load and queues">
      <h3>Router load & queues</h3>
      <article v-for="router in routers" :key="router.id" class="router-load" :data-testid="`router-load-${router.id}`">
        <h4>{{ router.name }} · MAC {{ router.mac }}</h4>
        <template v-if="queueDeviceResult(router.id)">
          <p>External ingress: {{ queueDeviceResult(router.id)!.router.ingressOffered }} requests offered / {{ queueDeviceResult(router.id)!.router.ingressCompleted }} completed.</p>
          <p>MS/TP waiting queue: {{ queueDeviceResult(router.id)!.waiting }} / {{ settings.queueDepth }} now · {{ queueDeviceResult(router.id)!.peakDepth }} peak · {{ number(queueDeviceResult(router.id)!.meanDepth) }} average. {{ queueDeviceResult(router.id)!.rejected }} rejected · {{ queueDeviceResult(router.id)!.timedOut }} timed out.</p>
          <p>External egress: {{ queueDeviceResult(router.id)!.router.egressForwarded }} requests forwarded · {{ queueDeviceResult(router.id)!.router.forwardingInFlight }} forwarding in flight · {{ queueDeviceResult(router.id)!.router.peakForwarding }} peak · {{ number(queueDeviceResult(router.id)!.router.meanForwarding) }} average in flight.</p>
        </template>
      </article>
      <p class="field-hint">MS/TP queue depth is waiting work for the router’s own token visits. External forwarding is shown separately; it is in-flight forwarding state, not a simulated IP transmit queue. External link bandwidth/concurrency and Reply Postponed are not modeled. Routed header sizes are adjustable estimates.</p>
    </section>
    <details class="mstp-assumptions"><summary>How to interpret these estimates</summary>
      <p>ReadProperty and ReadPropertyMultiple use one confirmed request and one immediate response. Sizes are editable planning estimates, not exact encodings or per-point guarantees. Segmentation, retries, Reply Postponed, CRC faults, lost tokens, and proxy discovery are not modeled.</p>
      <p>Global Who-Is is an unconfirmed MS/TP broadcast (MAC 255). Each other token holder queues one I-Am, even if it is configured as listening. It sends that I-Am on its own token visit, spending its own Max Info Frames and queue space. Non-token responders do not advertise themselves; a proxy would be required. I-Am responses are generated only after the Who-Is reaches the wire. Completing Who-Is means sending the broadcast, not completing discovery.</p>
      <p>External source requests are queued on their selected ingress router. External destinations use a selected egress router and configurable external round-trip delay; the original MS/TP initiator holds the token for the immediate reply. Both external endpoints would bypass the trunk, so that combination is rejected. Routed NPDU size is a planning estimate, separate from APDU sizes.</p>
      <p>Read intervals are per target: 20 controllers at a 1-second interval means 20 requests/sec through one source. A run visits every target once, spaced across the interval; blank run count repeats until the window ends. Source MACs, targets, interval, start offset, run count, type, and sizes are independent for every scheduler.</p>
      <p>8N1 serial framing, 10-byte data-frame overhead, 8-byte token frames, and 40-bit turnaround are included. The configured NPDU header is added separately; global Who-Is and its I-Am traffic use at least 6 NPDU bytes for global routing. PFM gap scans remain amortized with Npoll=50. A sole token holder uses a virtual-visit maintenance approximation.</p>
      <p>Queues start empty. The limit counts waiting work per device, excluding in flight. Whole-transaction timeout includes queue wait; reply timeout starts at the last request bit and applies only to confirmed reads. Expired work is not retried. Bytes already being sent are not interrupted by an application timeout; late replies still occupy the wire and may trigger discovery responses.</p>
      <p>Latency averages include successful scheduled requests only; failed, pending, and automatically generated I-Am work are excluded. Read latency ends at the final response bit; Who-Is latency ends at broadcast transmission. Inspect each scheduler’s results when combining service types. A shorter latency does not imply fewer failures.</p>
      <p>Metrics use colors, icons, and explicit status text. Any observed rejection or timeout is an error, full queues/backlogs are warnings, and raw throughput/volume references are informational. Near-deadline means ≥80% of a whole-transaction timeout; high wire occupancy means ≥90%. These are planning indicators, not protocol limits or hardware certification.</p>
      <p>Samples cover up to 60 seconds / 200,000 events. Counts and queue depths describe that sample; projected totals use its completion rate. Disabled and future schedulers may offer no work in the sample. Token-budget estimates are unconstrained averages and cannot guarantee individual scheduler performance.</p>
      <p>References: <a href="https://store.chipkin.com/articles/how-often-should-a-bacnet-mstp-device-search-for-a-new-master" target="_blank" rel="noopener noreferrer">MS/TP maintenance and token budgets</a> · <a href="https://www.bacnetstack.com/documentation/data-links/bacnet-mstp/network-port/" target="_blank" rel="noopener noreferrer">MS/TP port and timing settings</a> · <a href="https://sourceforge.net/p/bacnet/discussion/402141/thread/df097814/" target="_blank" rel="noopener noreferrer">I-Am token-use behavior</a> · <a href="https://bacnet.org/wp-content/uploads/sites/4/2022/06/Karg_2010.pdf" target="_blank" rel="noopener noreferrer">MS/TP subordinate discovery and proxies</a>.</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import MstpSchedulerEditor from './MstpSchedulerEditor.vue';
import MstpMetric from './MstpMetric.vue';
import MstpRequestFlow from './MstpRequestFlow.vue';
import PdfExportDialog from './diagram/dialogs/PdfExportDialog.vue';
import { parseMstpConfig, mstpFilename, type MstpConfig } from '../lib/mstp-config';
import AppButton from './AppButton.vue';
import { mstpHealth } from '../lib/mstp-health';
import { createMstpScheduler, type MstpService } from '../lib/mstp-schedulers';
import { calculateMstpThroughput, type MstpTrafficDevice } from '../lib/mstp-throughput';

const baudRates = [9600, 19200, 38400, 57600, 76800, 115200];
const preset = ref('supervisor');
const simulationTitle = ref('MS/TP trunk simulation');
const configFile = ref<HTMLInputElement | null>(null);
const fileNotice = ref('');
const fileError = ref(false);
const loadingConfig = ref(false);
const exportingPdf = ref(false);
const pdfTheme = ref<'light' | 'dark'>('light');
const pdfDialog = ref<{ open: () => void; close: () => void } | null>(null);
const requestFlow = ref<InstanceType<typeof MstpRequestFlow> | null>(null);
const settings = reactive({ baudRate: 38400, maxMaster: 7, maxInfoFrames: 10, confirmed: true,
  requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
  usageTimeoutMs: 20, durationSeconds: 60, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction' as 'transaction' | 'reply' });
let nextId = 0;
const createDevice = (mac: number): MstpTrafficDevice => ({ id: nextId++, name: mac === 0 ? 'MS/TP router' : `Controller ${mac}`, kind: mac === 0 ? 'router' : 'device',
  mac, role: mac === 0 ? 'poller' : 'listener', targetMac: mac === 0 ? 1 : 0, targetMode: mac === 0 ? 'all' : 'single', pollsPerSecond: 1, maxInfoFrames: null });
const devices = ref<MstpTrafficDevice[]>(Array.from({ length: 8 }, (_, index) => createDevice(index)));
let nextSchedulerId = 0;
const makeScheduler = (sourceId: number, service: MstpService = 'read-property') => {
  const s = createMstpScheduler(nextSchedulerId++, sourceId, service);
  if (devices.value.find(d => d.id === sourceId)?.kind === 'router') s.sourceEndpoint = 'external';
  return s;
};
const schedulers = ref([makeScheduler(devices.value[0].id)]);
const routers = computed(() => devices.value.filter(d => d.kind === 'router'));
const result = computed(() => calculateMstpThroughput({ ...settings, devices: devices.value, schedulers: schedulers.value }));
function snapshot(): MstpConfig {
  return parseMstpConfig(JSON.parse(JSON.stringify({ format: 'bacnet-studio-mstp', version: 1,
    title: simulationTitle.value, input: { ...settings, devices: devices.value, schedulers: schedulers.value } })));
}
function notice(message: string, error = false) { fileNotice.value = message; fileError.value = error; }
function saveConfig() {
  try {
    const config = snapshot();
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${mstpFilename(config.title)}.mstp.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice(`Configuration downloaded as ${link.download}.`);
  } catch (error) { notice(error instanceof Error ? error.message : 'Could not save the configuration.', true); }
}
async function restoreConfig(event: Event) {
  const element = event.target as HTMLInputElement;
  const file = element.files?.[0];
  if (!file) return;
  loadingConfig.value = true;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a configuration file smaller than 2 MB.');
    const config = parseMstpConfig(JSON.parse(await file.text()));
    const { devices: restoredDevices, schedulers: restoredSchedulers, ...restoredSettings } = config.input;
    Object.assign(settings, restoredSettings);
    devices.value = restoredDevices; schedulers.value = restoredSchedulers;
    simulationTitle.value = config.title;
    nextId = Math.max(...restoredDevices.map(d => d.id)) + 1;
    nextSchedulerId = restoredSchedulers.reduce((max, s) => Math.max(max, s.id + 1), 0);
    preset.value = 'custom';
    notice(`Restored ${config.title || 'MS/TP configuration'}: ${devices.value.length} stations and ${schedulers.value.length} schedulers.`);
  } catch (error) { notice(`Configuration was not restored. ${error instanceof Error ? error.message : 'Invalid configuration file.'}`, true); }
  finally { loadingConfig.value = false; element.value = ''; }
}
async function exportPdf() {
  pdfDialog.value?.close();
  exportingPdf.value = true;
  try {
    const config = snapshot();
    if (!requestFlow.value) throw new Error('The request flow is unavailable.');
    const diagram = await requestFlow.value.exportImage(pdfTheme.value);
    const { createMstpPdf } = await import('../lib/export-mstp-pdf');
    const pdf = await createMstpPdf(config, diagram);
    pdf.save(`${mstpFilename(config.title)}.pdf`);
    notice('Simulation PDF report downloaded.');
  } catch (error) { notice(error instanceof Error ? error.message : 'Could not export the PDF report.', true); }
  finally { exportingPdf.value = false; }
}
const health = computed(() => result.value.valid ? mstpHealth(result.value.queue, { ...settings, devices: devices.value }) : null);
function addScheduler(service: MstpService) {
  const source = devices.value.find(d => d.role === 'poller');
  schedulers.value.push(makeScheduler(source?.id ?? -1, service));
}
function removeScheduler(id: number) { schedulers.value = schedulers.value.filter(s => s.id !== id); }
const incomingReplies = computed(() => {
  const rates = new Map<number, number>();
  if (result.value.valid) {
    for (const target of result.value.queue.targets.filter(t => t.service === 'read-property' || t.service === 'read-property-multiple')) rates.set(target.targetMac, (rates.get(target.targetMac) ?? 0) + target.completedPerSecond);
  }
  return rates;
});
const number = (value: number, decimals = 2) => value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const latency = (value: number | null | undefined) => value == null ? '—' : `${number(value)} ms`;
function queueDeviceResult(id: number) { return result.value.valid ? result.value.queue.devices.find(device => device.id === id) : undefined; }
function deviceResult(id: number) { return result.value.valid ? result.value.devices.find(device => device.id === id) : undefined; }
function setOverride(device: MstpTrafficDevice, event: Event) {
  const value = (event.target as HTMLInputElement).value;
  device.maxInfoFrames = value === '' ? null : Number(value);
}
function resizeDevices(event: Event) {
  const input = event.target as HTMLInputElement;
  const count = Number(input.value);
  if (!Number.isInteger(count) || count < 1 || count > 128) { input.value = String(devices.value.length); return; }
  if (count < devices.value.length) devices.value.splice(count);
  while (devices.value.length < count) {
    const used = new Set(devices.value.map(device => device.mac));
    const mac = Array.from({ length: 128 }, (_, index) => index).find(value => !used.has(value))!;
    devices.value.push(createDevice(mac));
  }
}
function addRouter() {
  const used = new Set(devices.value.map(d => d.mac));
  const mac = Array.from({ length: 128 }, (_, i) => i).find(i => !used.has(i));
  if (mac === undefined) return;
  const d = createDevice(mac);
  Object.assign(d, { name: `Router ${routers.value.length + 1}`, kind: 'router', role: 'poller' });
  devices.value.push(d);
  settings.maxMaster = Math.max(settings.maxMaster, mac);
}
function loadPreset() {
  Object.assign(settings, { baudRate: 38400, maxMaster: preset.value === 'sparse' ? 127 : 7,
    maxInfoFrames: preset.value === 'distributed' ? 1 : 10, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
    usageTimeoutMs: 20, durationSeconds: 60, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction' as 'transaction' | 'reply' });
  devices.value = Array.from({ length: 8 }, (_, index) => {
    const device = createDevice(preset.value === 'sparse' ? index * 8 : index);
    if (preset.value === 'sparse') { device.targetMode = 'single'; device.targetMac = index === 0 ? 8 : 0; device.pollsPerSecond = 100; }
    if (preset.value === 'distributed') { device.targetMode = 'single'; device.role = 'poller'; device.pollsPerSecond = 10; }
    if (preset.value === 'quiet') device.role = 'listener';
    return device;
  });
  schedulers.value = preset.value === 'quiet' ? [] : devices.value.filter(d => d.role === 'poller').map(d => {
    const scheduler = makeScheduler(d.id);
    if (preset.value === 'distributed') { scheduler.targetMode = 'single'; scheduler.targetMac = d.mac === 0 ? 1 : 0; scheduler.intervalSeconds = .1; }
    if (preset.value === 'sparse') scheduler.intervalSeconds = .01;
    return scheduler;
  });
}
</script>

<style scoped>
.mstp-calculator { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.3rem; min-width: 0; }
.mstp-file-actions { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; }
.mstp-file-actions > label { flex: 1 1 15rem; }
.mstp-file-error { color: var(--ace-danger-text); }
.mstp-heading, .mstp-device-heading { display: flex; align-items: start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
.mstp-heading > *, .mstp-device-heading > * { min-width: 0; max-width: 100%; }
.eyebrow { color: var(--primary); font: 600 .7rem var(--font-mono); letter-spacing: .08em; margin-bottom: .4rem; }
h2, h3 { font-family: var(--font-heading); margin: 0 0 .4rem; }
h2 { font-size: 1.4rem; } h3 { font-size: 1rem; }
.mstp-settings { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
fieldset { border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 1rem; min-width: 0; }
legend { padding: 0 .4rem; color: var(--secondary); font-size: .85rem; }
.mstp-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
label { display: grid; align-content: start; gap: .4rem; color: var(--text-secondary); font-size: .8rem; }
input, select { width: 100%; box-sizing: border-box; min-width: 0; }
input:disabled, select:disabled { opacity: .45; }
summary { cursor: pointer; color: var(--secondary); font-size: .9rem; }
.mstp-advanced .mstp-fields { margin-top: 1rem; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.mstp-row-hint { display: block; color: var(--text-muted); font-size: .7rem; margin-top: .35rem; }
.mstp-table-wrap { min-width: 0; max-width: 100%; overflow-x: auto; border: 1px solid var(--border-color); border-radius: var(--radius-md); }
.mstp-table-wrap:focus-visible { outline: 2px solid var(--secondary); outline-offset: 2px; }
.mstp-device-table { border-collapse: collapse; width: 100%; min-width: 100rem; }
.mstp-device-table th { text-align: left; color: var(--text-secondary); font-size: .75rem; font-weight: 500; white-space: normal; }
.mstp-device-table th, .mstp-device-table td { padding: .65rem; border-bottom: 1px solid var(--border-color); vertical-align: middle; }
.mstp-device-table :is(th, td):nth-child(1) { min-width: 11rem; }
.mstp-device-table :is(th, td):nth-child(2) { min-width: 5.5rem; }
.mstp-device-table :is(th, td):nth-child(3) { min-width: 15rem; }
.mstp-device-table :is(th, td):nth-child(4) { min-width: 12rem; }
.mstp-device-table :is(th, td):nth-child(5), .mstp-device-table :is(th, td):nth-child(6) { min-width: 8rem; }
.mstp-device-table :is(th, td):nth-child(n+7) { min-width: 8rem; }
.mstp-device-table input, .mstp-device-table select { min-height: 2.6rem; padding: .55rem .65rem; font-size: .825rem; }
.mstp-device-table select { padding-right: 2rem; }
.mstp-device-table input[type="number"] { min-width: 4.2rem; font-family: var(--font-mono); }
.mstp-completed { color: var(--ace-text); font-family: var(--font-mono); text-align: right; }
.mstp-queue-stat { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
.mstp-device-latency { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
.mstp-warning { color: var(--warning); }
.mstp-errors { background: var(--error-bg); color: var(--error); padding: 1rem; border-radius: var(--radius-md); }
.mstp-errors ul { margin: .6rem 0 0; padding-left: 1.3rem; }
.mstp-results { display: grid; gap: 1rem; }
.mstp-status[data-tone="bad"] { color: var(--ace-danger-text); border-color: var(--ace-danger-border); }
.mstp-status[data-tone="warning"] { color: var(--ace-warning-text); border-color: var(--ace-warning-border); }
.mstp-status { padding: .8rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); font-size: .9rem; }
.router-loads { display: grid; gap: .8rem; }
.router-load { padding: 1rem; border: 1px solid var(--ace-border); border-radius: var(--radius-md); background: var(--ace-bg-panel); }
.router-load p { margin: .5rem 0 0; font-size: .8rem; }
.mstp-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; }
.mstp-assumptions p { margin-top: .8rem; color: var(--text-secondary); font-size: .85rem; line-height: 1.6; }
.mstp-assumptions a { color: var(--secondary); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 1000px) { .mstp-settings { grid-template-columns: 1fr; } .mstp-advanced .mstp-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 600px) { .mstp-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } .mstp-fields { grid-template-columns: 1fr; } .mstp-metrics strong { font-size: 1.15rem; } }
</style>
