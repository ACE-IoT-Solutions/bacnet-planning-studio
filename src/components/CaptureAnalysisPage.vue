<template>
  <section class="capture-analysis" aria-labelledby="capture-analysis-title">
    <div class="glass-card">
      <p class="eyebrow">CAPTURE → ANALYZE → CONFIGURE</p><h2 id="capture-analysis-title">Packet Capture Analysis</h2>
      <p>Inspect an MS/TP trunk or Ethernet-side BACnet/IP capture, then use the observations to configure your network tools. Files are decoded locally in a browser worker using ot-pcap-processor. Capture bytes are not uploaded or saved in browser storage.</p>
      <AppFilePicker label="Analyze packet capture file" button-label="Choose capture file" accept=".pcap,.pcapng,.cap" :file-name="filename" description="PCAP / PCAPNG · up to 64 MiB · processed locally" :disabled="busy" @change="chooseFile" />
      <div class="capture-actions"><AppButton v-if="busy" @click="cancel">Cancel processing</AppButton><AppButton v-if="decoded || error" @click="clear">Clear analysis</AppButton></div>
      <p v-if="busy" role="status">Reading {{ filename }} locally…</p><p v-if="error" role="alert" class="capture-error">{{ error }}</p>
      <p v-if="!decoded && !busy">Start with a capture. Analysis does not change your current diagram or simulator configuration.</p>
    </div>
    <template v-if="decoded">
      <div class="glass-card">
        <h3>{{ filename }}</h3><p>{{ decoded.totalPackets.toLocaleString() }} capture records · ot-pcap-processor {{ decoded.version }} · {{ selected.serial.length.toLocaleString() }} decoded MS/TP frames and {{ selected.ip.length.toLocaleString() }} BACnet/IP frames in the current scope.</p>
        <p class="fingerprint">SHA-256: {{ sha256 }}</p>
        <section v-if="warnings.length" role="status" aria-label="Capture recovery notices"><AceBadge tone="warning">Capture recovery</AceBadge><ul><li v-for="warning in warnings" :key="warning">{{ warning }}</li></ul></section>
        <p>{{ decoded.invalidPackets }} invalid MS/TP frames · {{ decoded.unsupportedPackets }} other unsupported or damaged records across the file. Other/unclassified records are hidden from the plot by default. Enable the switch below in Entire capture to include them; they cannot be assigned to a selected interface, and some may be damaged BACnet rather than non-BACnet. Raw BACnet/Ethernet and other protocols are not classified by this analysis view.</p>
        <div class="capture-fields"><label>Analysis scope<select v-model="scope" aria-label="Capture analysis scope"><option v-for="item in scopes" :key="item.id" :value="item.id">{{ item.label }}</option></select></label><label>Traffic endpoints<select v-model="endpoints" aria-label="Capture traffic endpoints"><option value="wire">Captured sender / receiver</option><option value="logical">BACnet logical / routed addresses</option></select></label>
          <label>Traffic categories<select v-model="categories" aria-label="Capture category grouping"><option value="service">Service + request / reply</option><option value="family">Traffic family (reads, writes, discovery…)</option><option value="message">Message type (requests, replies…)</option><option value="delivery">Delivery (local / routed, unicast / broadcast)</option><option value="bvlc">BVLC function / IP envelope</option></select></label>
          <label>Endpoint grouping<select v-model="endpointGroup" aria-label="Capture endpoint grouping"><option value="endpoint">Individual endpoints</option><option value="host">Hosts / stations (combine UDP ports)</option><option value="network">BACnet networks / IPv4 /24 address groups</option></select></label>
        </div>
        <div class="capture-filters"><AceCheckbox v-model="includeControl" label="Include MS/TP control frames" description="Token passing, Poll For Master, test frames and Reply Postponed." /><AceCheckbox v-model="includeBvlcControl" label="Include BVLC control messages" description="BBMD tables, foreign-device registration, results and address resolution. Application packets keep their BVLC envelopes." /><AceCheckbox v-model="includeOther" label="Show non-BACnet / unclassified records" :disabled="scope !== 'all'" description="Includes records the decoder excluded. Some may be damaged BACnet; source/interface attribution is unavailable." /></div>
        <p>BVLC controls are BACnet traffic and are included by default. Pin a flow element to inspect captured result codes, registration TTLs, table entries, forwarded origins and IPv6 VMACs. The BVLC view counts each packet once by its outer envelope; it does not add a second copy of application traffic.</p>
        <p v-if="endpointGroup === 'network'">BACnet network grouping uses routed NPDU network numbers when logical endpoints are selected. IPv4 /24 groups are address buckets, not inferred subnet masks; native MS/TP endpoints group by capture interface.</p>
      </div>
      <p class="plot-hint">Plot filters and grouping affect this observed-traffic view only. Diagram and simulator previews keep the decoded observations available for review.</p>
      <CaptureTrafficFlow :traffic="traffic" :time-range="timeRange" />
      <div class="glass-card">
        <h3>Configure tools from this analysis</h3>
        <p>Review what was observed and what must be assumed before replacing a tool's configuration. The simulator keeps its own Sankey of modeled request outcomes; the chart above shows observed packet categories.</p>
        <div class="capture-handoffs">
          <section><h4>MS/TP simulator</h4><p>Choose a serial interface, or a trunk BACnet network and router from an IP capture. Review devices, workload groups and timing assumptions. This uses the decoded file in memory.</p><MstpCaptureImport :scope="scope" @apply="sendSimulator" /></section>
          <section><h4>Diagram Builder</h4><p>Create an address inventory from decoded BACnet frames in the current analysis scope. MS/TP nodes become a serial network. Observed IPv4 endpoints are grouped by an assumed prefix; subnet masks, switches, cables, BDTs and routed serial network types cannot be established from this capture alone.</p>
            <label>Assumed IPv4 grouping prefix<input v-model.number="cidr" type="number" min="1" max="30" aria-label="Capture diagram IPv4 prefix"></label>
            <p v-if="inventory">Preview: {{ inventory.subnets.length }} networks · {{ inventory.subnets.reduce((n, s) => n + s.devices.length, 0) }} device addresses. Confirm addressing and roles in the generated diagram.</p><p v-else>{{ inventoryError }}</p>
            <div class="capture-actions"><AppButton :disabled="!inventory" @click="sendDiagram">Replace diagram from capture</AppButton><AppButton :disabled="!inventory" @click="downloadDiagram">Download diagram JSON</AppButton></div>
          </section>
        </div>
        <p v-if="notice" role="status">{{ notice }}</p>
      </div>
    </template>
    <AppConfirmDialog :open="!!pendingDiagram" title="Replace current diagram?" :message="confirmationMessage" confirm-text="Replace diagram" @cancel="pendingDiagram = null" @confirm="confirmDiagram" ><p>This replaces the current diagram, including any configured topology and cabling, with the reviewed capture inventory.</p></AppConfirmDialog>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppButton from './AppButton.vue';
import AceCheckbox from './AceCheckbox.vue';
import AceBadge from './AceBadge.vue';
import AppFilePicker from './AppFilePicker.vue';
import AppConfirmDialog from './AppConfirmDialog.vue';
import CaptureTrafficFlow from './CaptureTrafficFlow.vue';
import MstpCaptureImport from './MstpCaptureImport.vue';
import { useCaptureSession } from '../composables/useCaptureSession';
import { handoffPlannerDiagram } from '../composables/usePlannerDiagramHandoff';
import { captureScopes, captureTraffic, selectedCaptureFrames, type CaptureScope, type CapturePlotOptions } from '../lib/capture-analysis';
import { captureTimeRange } from '../lib/capture-inspection';
import { captureDiagram } from '../lib/capture-diagram';
import { captureRecoveryWarnings } from '../lib/mstp-capture';
import type { DiagramProject } from '../lib/network-diagram';
import { mstpFilename, type MstpConfig } from '../lib/mstp-config';
const { decoded, filename, sha256, busy, error, read, clear, cancel } = useCaptureSession();
const scope = ref<CaptureScope>('all'), endpoints = ref<'wire' | 'logical'>('wire'), cidr = ref(24), notice = ref('');
const includeOther = ref(false), includeControl = ref(true), includeBvlcControl = ref(true);
const categories = ref<NonNullable<CapturePlotOptions['categories']>>('service'), endpointGroup = ref<NonNullable<CapturePlotOptions['endpointGroup']>>('endpoint');
watch(decoded, () => { scope.value = 'all'; notice.value = ''; includeOther.value = false; });
const scopes = computed(() => decoded.value ? captureScopes(decoded.value) : []);
const selected = computed(() => decoded.value ? selectedCaptureFrames(decoded.value, scope.value) : { serial: [], ip: [] });
const timeRange = computed(() => decoded.value ? captureTimeRange(decoded.value,scope.value) : null);
const warnings = computed(() => decoded.value ? captureRecoveryWarnings(decoded.value) : []);
const traffic = computed(() => decoded.value ? captureTraffic(decoded.value, scope.value, endpoints.value, { includeOther: includeOther.value, includeControl: includeControl.value, includeBvlcControl: includeBvlcControl.value, categories: categories.value, endpointGroup: endpointGroup.value }) : []);
const diagramPreview = computed(() => {
  if (!decoded.value) return { project: null, error: '' };
  try { return { project: captureDiagram(decoded.value, filename.value, scope.value, cidr.value), error: '' }; }
  catch (e) { return { project: null, error: e instanceof Error ? e.message : String(e) }; }
});
const inventory = computed(() => diagramPreview.value.project), inventoryError = computed(() => diagramPreview.value.error);
function chooseFile(event: Event) { const input = event.target as HTMLInputElement; const file = input.files?.[0]; if (file) void read(file); input.value = ''; }
function sendSimulator(config: MstpConfig) { window.dispatchEvent(new CustomEvent('ace-open-capture-simulator', { detail: config })); window.location.hash = 'calculator/mstp'; }
const pendingDiagram = ref<DiagramProject | null>(null), confirmationMessage = ref('');
function openDiagram() { window.dispatchEvent(new Event('ace-open-planned-diagram')); notice.value = 'Opened the observed address inventory in Diagram Builder.'; }
function confirmDiagram() {
  if (!pendingDiagram.value) return;
  try { if (handoffPlannerDiagram(pendingDiagram.value, () => true)) { pendingDiagram.value = null; openDiagram(); } }
  catch (e) { notice.value = `Could not replace diagram: ${String(e)}. Download the JSON instead.`; pendingDiagram.value = null; }
}
function sendDiagram() {
  if (!inventory.value) return;
  try { if (handoffPlannerDiagram(inventory.value, message => { confirmationMessage.value = message; pendingDiagram.value = JSON.parse(JSON.stringify(inventory.value)); return false; })) openDiagram(); }
  catch (e) { notice.value = `Could not replace the diagram. ${e instanceof Error ? e.message : String(e)} Use Download diagram JSON to retain the inventory.`; }
}
function downloadDiagram() {
  if (!inventory.value) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(inventory.value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = `${mstpFilename(filename.value)}.diagram.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>
<style scoped>
.capture-analysis { display: grid; gap: 1.5rem; min-width: 0; }
h2, h3, h4 { font-family: var(--font-heading); margin: .25rem 0 .75rem; overflow-wrap: anywhere; }
p, li { color: var(--ace-text-muted); font-size: .9rem; line-height: 1.65; }
.capture-fields, .capture-handoffs { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 1.5rem; }
.capture-handoffs > section { min-width: 0; }
label { display: grid; gap: .5rem; font-size: .85rem; }
.capture-filters { display: flex; flex-wrap: wrap; gap: 1rem; margin-top: 1rem; }
.capture-filters :deep(.ace-checkbox) { flex: 1 1 280px; }
.capture-actions { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: 1rem; }
.capture-error { color: var(--ace-danger-text); }
.fingerprint { overflow-wrap: anywhere; font-family: var(--font-mono); font-size: .75rem; }
</style>
