<template>
  <AppButton @click="open">Import packet capture</AppButton>
  <dialog ref="dialog" class="nmap-import-dialog capture-dialog" :class="{ 'capture-dialog--preview': preview }" aria-labelledby="capture-import-title" @close="cancelRead">
    <div class="pdf-export-dialog-header"><div><p class="eyebrow">MS/TP CAPTURE IMPORT</p><h3 id="capture-import-title">Build a trunk from a capture</h3></div><button class="pdf-dialog-close" type="button" aria-label="Close capture import" @click="dialog?.close()">×</button></div>
    <p class="pdf-export-description">Read an MS/TP or BACnet/IP PCAP/PCAPNG locally. For an IP-side router capture, select the trunk network whose external traffic you want to model. Review devices and workloads before applying.</p>
    <label class="bbmd-state-file-picker"><span>Packet capture (up to 64 MiB)</span><input type="file" accept=".pcap,.pcapng,.cap" aria-label="MS/TP packet capture" @change="readFile"></label>
    <p v-if="busy || notice" role="status">{{ busy ? 'Reading capture locally…' : notice }}</p>
    <p v-if="!decoded && !busy && !error" class="nmap-import-empty">Choose a packet capture to preview its trunk and workloads.</p>
    <p v-if="error || inferred?.error" role="alert" class="capture-error">{{ error || inferred?.error }}</p>
    <ul v-if="decoded && !preview && recoveryWarnings.length"><li v-for="warning in recoveryWarnings" :key="warning">{{ warning }}</li></ul>
    <div v-if="decoded" class="capture-fields">
      <label v-if="ipInterfaces.length">Capture perspective<select v-model="options.perspective" aria-label="Capture perspective"><option v-if="nativeInterfaces.length" value="mstp">MS/TP trunk</option><option value="ip">Router IP interface</option></select></label>
      <label>Capture interface<select v-model.number="options.interfaceId" aria-label="Capture interface"><option v-for="i in interfaces" :key="i.id" :value="i.id">Interface {{ i.id }} · {{ i.count.toLocaleString() }}</option></select></label>
      <div v-if="options.perspective === 'ip'">
        <label>Trunk BACnet network<select v-if="networks.length && !manualNetwork" v-model.number="options.network" aria-label="Trunk BACnet network"><option :value="null" disabled>Select the trunk to model</option><option v-for="n in networks" :key="n.network" :value="n.network">Network {{ n.network }} · {{ n.macs.length }} MACs</option></select><input v-else v-model.number="options.network" type="number" min="1" max="65534" aria-label="Trunk BACnet network" placeholder="1–65534"></label>
        <AppButton v-if="networks.length" variant="quiet" size="sm" @click="manualNetwork = !manualNetwork; options.network = null">{{ manualNetwork ? 'Choose a detected network' : 'Enter a network number' }}</AppButton>
      </div>
      <label v-if="options.perspective === 'ip' && options.network">Router IP interface<select v-if="routerChoices.length" v-model="options.routerEndpoint" aria-label="Router IP interface"><option :value="null" disabled>Select router interface</option><option v-for="endpoint in routerChoices" :key="endpoint" :value="endpoint">{{ endpoint }}</option></select><input v-else v-model="options.routerEndpoint" aria-label="Router IP interface" placeholder="192.0.2.1:47808"></label>
      <label v-if="options.perspective === 'ip'">Router MS/TP MAC (assumed)<input v-model.number="options.routerMac" type="number" min="0" max="127" aria-label="Assumed router MS/TP MAC"></label>
      <label v-if="options.perspective === 'ip'">Globally routed discovery<select v-model="options.includeGlobalBroadcasts" aria-label="Include global broadcasts"><option :value="true">Include (assumed forwarded)</option><option :value="false">Exclude</option></select></label>
      <label>Baud rate (confirm from trunk)<select v-model.number="options.baudRate"><option v-for="rate in [9600,19200,38400,57600,76800,115200]" :key="rate" :value="rate">{{ rate.toLocaleString() }} bps</option></select></label>
      <label>Workload grouping<select v-model="options.grouping" aria-label="Workload grouping"><option value="aggressive">Aggressive heuristics (recommended)</option><option value="detailed">Detailed property groups</option></select></label>
      <label>Interval statistic<select v-model="options.intervalStatistic"><option value="mean">Mean interval</option><option value="median">Median interval</option></select></label>
      <label>One-off requests<select v-model="options.includeSingletons"><option :value="true">Include once</option><option :value="false">Repeated requests only</option></select></label>
      <label>Repeated workloads<select v-model="options.repeat"><option :value="true">Continue periodically</option><option :value="false">Limit to observed request count</option></select></label>
    </div>
    <p v-if="decoded && options.perspective === 'ip' && (!options.network || !options.routerEndpoint)" role="status">Select the trunk’s BACnet network number and router interface to build its external-traffic model. Network numbers can also identify IP or other link types; choose the serial trunk you intend to simulate.</p>
    <template v-if="preview">
      <p v-if="preview.evidence.perspective === 'ip'" class="capture-summary">IP-side external traffic · network {{ preview.evidence.network }} via {{ preview.evidence.routerEndpoint }}. Local trunk traffic and token timing are not visible.</p>
      <p class="capture-summary">{{ preview.evidence.durationSeconds.toFixed(2) }} seconds · {{ preview.config.input.devices.length }} devices · {{ groups.length }} workload groups ({{ preview.config.input.schedulers.length }} detailed schedules) · {{ preview.evidence.requests }} original requests · {{ preview.evidence.retries }} retries · {{ preview.evidence.postponedFrames }} Reply Postponed frames</p>
      <ul><li v-for="warning in preview.evidence.warnings" :key="warning">{{ warning }}</li></ul>
      <p>{{ preview.evidence.invalidPackets }} invalid MS/TP frames excluded · {{ preview.evidence.unsupportedPackets }} other unsupported or damaged packets excluded · {{ preview.evidence.timestampMissing }} frames without timestamps · {{ preview.evidence.unmatchedReplies }} unmatched responses.</p>
      <details><summary>Node settings and evidence</summary><div class="capture-table"><table><thead><tr><th>MAC</th><th>Identity</th><th>Token seen</th><th>Router</th><th>{{ options.perspective === 'ip' ? 'Info Frames (assumed)' : 'Info Frames ≥' }}</th><th>Max Master evidence</th></tr></thead><tbody><tr v-for="n in preview.evidence.nodes" :key="n.mac"><td>{{ n.mac }}</td><td>{{ n.instance === null ? 'Unknown' : `Instance ${n.instance} · vendor ${n.vendorId}` }}</td><td>{{ n.tokenSeen ? 'Yes' : 'Not observed' }}</td><td>{{ n.router ? 'Routed NPCI seen' : 'Not observed' }}</td><td>{{ n.maxInfoFramesLowerBound }}</td><td>{{ options.perspective === 'ip' ? 'Not visible; assumed 127' : n.maxMasterWrap === null ? `≥ ${n.maxMasterLowerBound}; configured 127` : `${n.maxMasterWrap} wrap observed` }}</td></tr></tbody></table></div></details>
      <div v-if="options.grouping === 'aggressive'" class="capture-table"><table><thead><tr><th>Workload group</th><th>Schedules</th><th>Captured requests</th><th>Planned requests/sec</th><th>APDU sizes req / reply</th></tr></thead><tbody><tr v-for="group in groups" :key="group.key"><td>{{ group.name }}</td><td>{{ group.members.length }}</td><td>{{ groupRequests(group) }}</td><td>{{ groupSummary(group).requestsPerSecond.toFixed(2) }}</td><td>{{ groupSummary(group).requestBytes }} / {{ groupSummary(group).responseBytes }} bytes</td></tr></tbody></table></div>
      <details :open="options.grouping === 'detailed'"><summary>Detailed capture patterns ({{ preview.evidence.workloads.length }})</summary><p>Distinct source, destination, service and property-reference sets stay separate. Request/response sizes include APDU headers. Timing is measured between captured requests.</p>
        <div class="capture-table"><table><thead><tr><th>Workload</th><th>Count</th><th>Mean / median interval</th><th>APDU bytes req / reply</th><th>Replies / errors</th><th>Postponed</th></tr></thead><tbody><tr v-for="w in preview.evidence.workloads.slice(0, limit)" :key="w.id"><td>{{ w.name }}<details><summary>Property references</summary><code>{{ w.signature }}</code><p>Captured response latency: {{ w.meanResponseMs?.toFixed(2) ?? 'Unknown' }} ms (includes token/wire wait)</p></details></td><td>{{ w.count }}</td><td>{{ seconds(w.meanIntervalSeconds) }} / {{ seconds(w.medianIntervalSeconds) }}</td><td>{{ w.requestBytes }} / {{ w.responseBytes }}{{ w.responseSizeObserved ? '' : ' (reply default)' }}</td><td>{{ w.replies }} / {{ w.errors }}</td><td>{{ w.postponed }}</td></tr></tbody></table></div>
        <AppButton v-if="limit < preview.evidence.workloads.length" size="sm" @click="limit += 100">Show more workloads</AppButton>
      </details>
      <p v-if="validationErrors.length" role="alert" class="capture-error">{{ validationErrors.join(' ') }}</p>
    </template>
    <div class="pdf-export-dialog-actions"><AppButton @click="dialog?.close()">Cancel</AppButton><AppButton variant="primary" :disabled="!preview || busy || validationErrors.length > 0" @click="apply">Replace simulation with capture configuration</AppButton></div>
  </dialog>
</template>
<script setup lang="ts">
import { computed, ref, reactive, watch, onBeforeUnmount } from 'vue';
import AppButton from './AppButton.vue';
import { inferIpMstpCapture, ipCaptureNetworks } from '../lib/mstp-ip-capture';
import { captureRecoveryWarnings, inferMstpCapture, type DecodedCapture, type CaptureOptions } from '../lib/mstp-capture';
import { mstpWorkloadGroups, mstpWorkloadSummary, type MstpWorkloadGroup } from '../lib/mstp-workload-groups';
import { parseMstpConfig, type MstpConfig } from '../lib/mstp-config';
import { calculateMstpThroughput } from '../lib/mstp-throughput';
const emit = defineEmits<{ apply: [config: MstpConfig] }>();
const dialog = ref<HTMLDialogElement | null>(null), decoded = ref<DecodedCapture | null>(null);
const busy = ref(false), error = ref(''), notice = ref(''), filename = ref(''), sha256 = ref(''), limit = ref(100);
const recoveryWarnings = computed(() => decoded.value ? captureRecoveryWarnings(decoded.value) : []);
const options = reactive<CaptureOptions>({ interfaceId: 0, baudRate: 38400, intervalStatistic: 'mean', includeSingletons: true, repeat: true, grouping: 'aggressive', perspective: 'mstp', network: null, routerEndpoint: null, routerMac: 0, includeGlobalBroadcasts: true });
const manualNetwork = ref(false);
let worker: Worker | null = null, generation = 0;
const nativeInterfaces = computed(() => decoded.value?.interfaces.filter(i => i.linkType === 165).map(i => ({ ...i, count: decoded.value!.frames.filter(f => f.interface === i.id).length })) ?? []);
const ipInterfaces = computed(() => decoded.value?.ipInterfaces?.map(i => ({ ...i, count: decoded.value!.ipFrames!.filter(f => f.interface === i.id).length })) ?? []);
const interfaces = computed(() => options.perspective === 'ip' ? ipInterfaces.value : nativeInterfaces.value);
const networks = computed(() => decoded.value ? ipCaptureNetworks(decoded.value, options.interfaceId) : []);
const routerChoices = computed(() => {
  if (!options.network || !decoded.value) return [];
  const known = networks.value.find(n => n.network === options.network)?.routers ?? [];
  return known.length ? known : [...new Set((decoded.value.ipFrames ?? []).filter(f => f.interface === options.interfaceId).flatMap(f => [f.originEndpoint, ...(f.broadcastDelivery ? [] : [f.outerDestination])]))].sort();
});
watch(() => options.perspective, () => { options.interfaceId = interfaces.value.find(i => i.count > 0)?.id ?? 0; options.network = null; options.routerEndpoint = null; });
watch([() => options.network, () => options.interfaceId], () => {
  options.routerEndpoint = routerChoices.value.length === 1 ? routerChoices.value[0]! : null;
  const macs = new Set(networks.value.find(n => n.network === options.network)?.macs);
  options.routerMac = Array.from({ length: 128 }, (_, i) => i).find(i => !macs.has(i)) ?? 0;
});
const inferred = computed(() => {
  if (!decoded.value || options.perspective === 'ip' && (!options.network || !options.routerEndpoint)) return null;
  try { return { value: options.perspective === 'ip' ? inferIpMstpCapture(decoded.value, filename.value, sha256.value, options) : inferMstpCapture(decoded.value, filename.value, sha256.value, options), error: '' }; }
  catch (e) { return { value: null, error: e instanceof Error ? e.message : String(e) }; }
});
const preview = computed(() => inferred.value?.value);
const groups = computed(() => preview.value ? mstpWorkloadGroups(preview.value.config.input.schedulers) : []);
function groupSummary(group: MstpWorkloadGroup) { return mstpWorkloadSummary(group, preview.value!.config.input.devices, preview.value!.config.input.durationSeconds); }
function groupRequests(group: MstpWorkloadGroup) { const ids = new Set(group.members.map(s => s.id)); return preview.value!.evidence.workloads.filter(w => ids.has(w.id)).reduce((sum, w) => sum + w.count, 0); }
const validationErrors = computed(() => { if (!preview.value) return []; const r = calculateMstpThroughput(preview.value.config.input); return r.valid ? [] : r.errors; });
function open() { error.value = ''; dialog.value?.showModal(); }
function cancelRead() { generation++; worker?.terminate(); worker = null; busy.value = false; }
async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
  cancelRead(); const current = generation;
  decoded.value = null; error.value = ''; notice.value = ''; limit.value = 100; options.network = null; options.routerEndpoint = null; manualNetwork.value = false;
  if (file.size > 64 * 1024 * 1024) { error.value = 'Choose a capture no larger than 64 MiB.'; return; }
  busy.value = true; filename.value = file.name;
  try {
    const buffer = await file.arrayBuffer(); if (current !== generation) return;
    worker = new Worker(new URL('../lib/mstp-capture.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = event => {
      if (current !== generation) return;
      busy.value = false; worker?.terminate(); worker = null;
      if (event.data.error) { error.value = event.data.error; return; }
      decoded.value = event.data.decoded; sha256.value = event.data.sha256;
      options.perspective = nativeInterfaces.value.some(i => i.count > 0) ? 'mstp' : 'ip';
      options.interfaceId = interfaces.value.find(i => i.count > 0)?.id ?? 0;
      if (!interfaces.value.some(i => i.count > 0)) error.value = 'No supported MS/TP or BACnet/IP packets were found in this capture.';
      else if (inferred.value?.error) error.value = inferred.value.error;
      else notice.value = `Decoded by ot-pcap-processor ${decoded.value!.version}. The capture stays on your computer.`;
    };
    worker.onerror = () => { busy.value = false; error.value = 'The capture decoder could not start. Close this dialog and try again.'; worker?.terminate(); worker = null; };
    worker.postMessage(buffer, [buffer]);
  } catch (e) { busy.value = false; error.value = e instanceof Error ? e.message : String(e); }
}
function apply() { if (!preview.value) return; try { emit('apply', parseMstpConfig(preview.value.config)); dialog.value?.close(); decoded.value = null; } catch (e) { error.value = e instanceof Error ? e.message : String(e); } }
function seconds(value: number | null) { return value === null ? 'Once' : `${value.toFixed(3)} s`; }
onBeforeUnmount(cancelRead);
</script>
<style scoped>
.capture-dialog { max-height: calc(100dvh - 2rem); }
.capture-dialog--preview { width: min(1120px, calc(100vw - 2rem)); }
.capture-dialog p:not(.eyebrow):not(.pdf-export-description), .capture-dialog li { font-size: .85rem; line-height: 1.6; }
.capture-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 1rem; }
label { display: grid; gap: .5rem; font-size: .8rem; }
.capture-summary { font-weight: 700; }
.capture-error { color: var(--ace-danger-text); }
.capture-table { overflow-x: auto; margin-block: .75rem; }
table { width: 100%; border-collapse: collapse; font-size: .75rem; }
th, td { text-align: left; padding: .65rem; border-bottom: 1px solid var(--ace-border); vertical-align: top; }
code { white-space: pre-wrap; overflow-wrap: anywhere; }
details { margin-block: 1rem; }
</style>
