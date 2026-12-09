<template>
  <section class="mstp-calculator glass-card" aria-labelledby="mstp-throughput-title">
    <div class="mstp-heading">
      <div><p class="eyebrow">MS/TP CAPACITY PLANNING</p><h2 id="mstp-throughput-title">APDU throughput simulator</h2>
        <p class="field-hint">Tune the trunk, assign device behavior, and estimate how much polling traffic it can carry.</p></div>
      <label>Scenario<select v-model="preset" @change="loadPreset"><option value="supervisor">One poller, listening controllers</option><option value="distributed">Every device polls</option><option value="sparse">Sparse MACs, busy supervisor</option><option value="quiet">All devices listening</option></select></label>
    </div>

    <div class="mstp-settings">
      <fieldset><legend>Trunk & token</legend><div class="mstp-fields">
        <label>Baud rate<select v-model.number="settings.baudRate"><option v-for="rate in baudRates" :key="rate" :value="rate">{{ rate.toLocaleString() }} bps</option></select></label>
        <label>Max Master<input v-model.number="settings.maxMaster" type="number" min="0" max="127"></label>
        <label>Default Max Info Frames<input v-model.number="settings.maxInfoFrames" type="number" min="1" max="255"></label>
        <label>Device count<input :value="devices.length" aria-label="Device count" type="number" min="1" max="128" @change="resizeDevices"></label>
      </div></fieldset>
      <fieldset><legend>Application traffic</legend><div class="mstp-fields">
        <label>Exchange<select v-model="settings.confirmed"><option :value="true">Confirmed request + reply</option><option :value="false">Unconfirmed message</option></select></label>
        <label>Request APDU (bytes)<input v-model.number="settings.requestBytes" type="number" min="1" max="499"></label>
        <label>Response APDU (bytes)<input v-model.number="settings.responseBytes" type="number" min="1" max="499" :disabled="!settings.confirmed"></label>
        <label>Estimate window (seconds)<input v-model.number="settings.durationSeconds" type="number" min="1" max="86400"></label>
      </div></fieldset>
    </div>
    <details class="mstp-advanced"><summary>Advanced timing & encapsulation</summary><div class="mstp-fields">
      <label>NPDU header (bytes)<input v-model.number="settings.npduBytes" type="number" min="2" max="50"></label>
      <label>Reply delay (ms)<input v-model.number="settings.replyDelayMs" type="number" min="0" max="250" step="0.1" :disabled="!settings.confirmed"></label>
      <label>Token-use delay (ms)<input v-model.number="settings.tokenUseDelayMs" type="number" min="0" max="15" step="0.1"></label>
      <label>PFM timeout (ms)<input v-model.number="settings.usageTimeoutMs" type="number" min="20" max="100"></label>
    </div></details>

    <div class="mstp-device-heading"><div><h3>Devices & polling demand</h3><p class="field-hint">Listeners still pass the token and answer requests. Responders answer requests without joining the token ring.</p></div>
      <div class="mstp-actions"><AppButton size="sm" @click="setAllRoles('poller')">All polling</AppButton><AppButton size="sm" @click="setAllRoles('listener')">All listening</AppButton></div>
    </div>
    <div class="mstp-table-wrap"><table class="mstp-device-table">
      <caption class="sr-only">MS/TP device configuration, estimated completed transactions per second, and average initiated transaction latency</caption>
      <thead><tr><th>Device</th><th>MAC</th><th>Behavior</th><th>Target MAC</th><th>Demand / sec</th><th>Info frames</th><th>Completed / sec</th><th>Avg initiated latency*</th></tr></thead>
      <tbody><tr v-for="(device, index) in devices" :key="device.id">
        <td><input v-model="device.name" :aria-label="`Device ${index + 1} name`"></td>
        <td><input v-model.number="device.mac" :aria-label="`Device ${index + 1} MAC`" type="number" min="0" :max="device.role === 'responder' ? 254 : 127"></td>
        <td><select v-model="device.role" :aria-label="`Device ${index + 1} behavior`"><option value="poller">Actively polling</option><option value="listener">Listening (token holder)</option><option value="responder">Responder (no token)</option></select></td>
        <td><input v-model.number="device.targetMac" :aria-label="`Device ${index + 1} target MAC`" type="number" min="0" max="254" :disabled="device.role !== 'poller' || !settings.confirmed"></td>
        <td><input v-model.number="device.pollsPerSecond" :aria-label="`Device ${index + 1} demand per second`" type="number" min="0" max="10000" step="0.1" :disabled="device.role !== 'poller'"></td>
        <td><input :value="device.maxInfoFrames ?? ''" :placeholder="String(settings.maxInfoFrames)" :aria-label="`Device ${index + 1} Max Info Frames override`" type="number" min="1" max="255" :disabled="device.role !== 'poller'" @input="setOverride(device, $event)"></td>
        <td class="mstp-completed" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ result.valid ? number(deviceResult(device.id)?.completed ?? 0) : '—' }}</td>
        <td class="mstp-device-latency" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ latency(deviceResult(device.id)?.meanLatencyMs, deviceResult(device.id)?.limited) }}</td>
      </tr></tbody>
    </table></div>
    <p class="field-hint">Demand is initiated transactions per second per poller, not point count. A ReadPropertyMultiple exchange may carry many points. Blank Info frames uses the trunk default.</p>

    <div v-if="!result.valid" class="mstp-errors" role="alert"><strong>Check the configuration</strong><ul><li v-for="error in result.errors" :key="error">{{ error }}</li></ul></div>
    <div v-else class="mstp-results" aria-live="polite">
      <p class="mstp-status" :class="{ 'mstp-warning': result.limited }">{{ result.limited ? 'Demand exceeds the available token budget for one or more pollers.' : result.offered === 0 ? 'Idle application traffic — token maintenance still runs.' : 'Configured polling demand fits the estimated token budget.' }}</p>
      <div class="mstp-metrics">
        <div><span>Completed transactions / sec</span><strong data-testid="completed-rate">{{ number(result.completed) }}</strong><small>{{ number(result.offered) }} offered / sec</small></div>
        <div><span>Loaded capacity / sec</span><strong>{{ number(result.capacity) }}</strong><small>All enabled pollers continuously backlogged</small></div>
        <div><span>Transactions in {{ number(settings.durationSeconds, 0) }} sec</span><strong>{{ number(result.transactions, 0) }}</strong><small>Steady-state estimate; excludes startup</small></div>
        <div><span>APDUs / sec</span><strong>{{ number(result.apdusPerSecond) }}</strong><small>{{ settings.confirmed ? 'Two APDUs per completed request/reply' : 'One APDU per unconfirmed message' }}</small></div>
        <div><span>Mean token rotation</span><strong>{{ number(result.rotationMs) }} ms</strong><small>Includes periodic maintenance</small></div>
        <div><span>Unserved demand / sec</span><strong>{{ number(Math.max(0, result.offered - result.completed)) }}</strong><small>{{ result.limited ? 'Queue grows if demand continues' : 'No sustained queue growth modeled' }}</small></div>
        <div><span>Average transaction latency*</span><strong data-testid="mean-latency">{{ latency(result.meanLatencyMs, result.limited) }}</strong><small>{{ result.limited ? 'No finite steady-state mean: queue grows' : result.offered === 0 ? 'No initiated transactions to average' : 'Ready to final reply bit; unconfirmed ends at send' }}</small></div>
        <div><span>Average token wait*</span><strong>{{ result.offered > 0 ? `${number(result.meanTokenWaitMs)} ms` : '—' }}</strong><small>Half a rotation; excludes queued work</small></div>
        <div><span>{{ settings.confirmed ? 'Request/reply time' : 'Message transmit time' }}</span><strong>{{ number(result.exchangeCompletionMs) }} ms</strong><small>First request bit to completion; excludes token wait</small></div>
      </div>
      <div class="mstp-budget">
        <h3>Where each rotation goes</h3>
        <div class="mstp-budget-bar" role="img" :aria-label="`Traffic ${number(result.trafficMs)} ms, token handoff ${number(result.tokenMs + result.accessMs)} ms, maintenance ${number(result.maintenanceMs)} ms`">
          <span class="mstp-budget-traffic" :style="{ width: `${result.trafficMs / result.rotationMs * 100}%` }"></span>
          <span class="mstp-budget-token" :style="{ width: `${(result.tokenMs + result.accessMs) / result.rotationMs * 100}%` }"></span>
          <span class="mstp-budget-pfm" :style="{ width: `${result.maintenanceMs / result.rotationMs * 100}%` }"></span>
        </div>
        <div class="mstp-budget-legend"><span>● Exchanges & replies {{ number(result.trafficMs) }} ms</span><span>● Token handoff {{ number(result.tokenMs + result.accessMs) }} ms</span><span>● Poll For Master {{ number(result.maintenanceMs) }} ms</span></div>
        <p class="field-hint">{{ result.managerCount }} token holders · {{ result.emptyAddresses }} non-manager MAC slots through Max Master · {{ number(result.wireUtilization) }}% wire occupancy · {{ number(result.payloadBps / 1000) }} kbit/s APDU payload</p>
      </div>
    </div>
    <p class="field-hint">*Average latency estimates assume uniformly timed arrivals with no existing backlog: half a token rotation plus request/reply time (or unconfirmed transmit time). Overloaded pollers show Unbounded; idle devices show —. These are analytical estimates, not sampled latency measurements.</p>
    <details class="mstp-assumptions"><summary>How to interpret these estimates</summary>
      <p>One confirmed transaction means one request APDU and one immediate response APDU from the selected target. A reply uses the initiator’s token visit; it does not spend the target’s Info Frames budget. Listening devices can reply. Unconfirmed traffic counts sent messages and does not imply acknowledged delivery.</p>
      <p>This is a steady-state planning model with uniform demand, 8N1 framing, an 8-byte token frame, 10-byte data-frame overhead, and 40-bit turnaround. APDU byte counts include application headers; the configured NPDU header is added to each frame. Reply delay includes turnaround. Token-use delay has a 40-bit minimum. Periodic Poll For Master uses Npoll = 50 and amortized gap scans, following the primer model.</p>
      <p>*Mean token wait assumes uniformly timed arrivals without backlog. Average transaction latency starts when a request is ready and ends at the last response bit, or the last request bit for unconfirmed traffic; it excludes trailing turnaround silence. The overall average is weighted by initiated transaction rate. Per-device statistics describe initiated traffic, so listeners and responders have no average even when they answer requests. Queueing within a token visit and across visits is not estimated; when any poller exceeds capacity, the overall steady-state latency is unbounded. The estimate window affects transaction totals, not steady-state latency.</p>
      <p>Loaded capacity assumes the currently enabled pollers all have continuous work; it is not a guaranteed rate for every traffic mix. A single token holder uses an approximate virtual-visit maintenance cycle and sends no token to itself.</p>
      <p>Excludes startup discovery, lost tokens, errors, retries, Reply Postponed, segmentation, extended frames, and unsolicited COV/alarm traffic. Response processing must fit the immediate-reply timing of the actual devices. Configure additional pollers to budget other initiated traffic. The same Max Master is assumed on every token holder.</p>
      <p>References: <a href="https://store.chipkin.com/articles/how-often-should-a-bacnet-mstp-device-search-for-a-new-master" target="_blank" rel="noopener noreferrer">MS/TP maintenance and token budgets</a> · <a href="https://www.bacnetstack.com/documentation/data-links/bacnet-mstp/network-port/" target="_blank" rel="noopener noreferrer">MS/TP port and timing settings</a>.</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import AppButton from './AppButton.vue';
import { calculateMstpThroughput, type MstpDeviceRole, type MstpTrafficDevice } from '../lib/mstp-throughput';

const baudRates = [9600, 19200, 38400, 57600, 76800, 115200];
const preset = ref('supervisor');
const settings = reactive({ baudRate: 38400, maxMaster: 7, maxInfoFrames: 10, confirmed: true,
  requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
  usageTimeoutMs: 20, durationSeconds: 60 });
let nextId = 0;
const createDevice = (mac: number): MstpTrafficDevice => ({ id: nextId++, name: mac === 0 ? 'Supervisor' : `Controller ${mac}`,
  mac, role: mac === 0 ? 'poller' : 'listener', targetMac: mac === 0 ? 1 : 0, pollsPerSecond: mac === 0 ? 20 : 1, maxInfoFrames: null });
const devices = ref<MstpTrafficDevice[]>(Array.from({ length: 8 }, (_, index) => createDevice(index)));
const result = computed(() => calculateMstpThroughput({ ...settings, devices: devices.value }));
const number = (value: number, decimals = 2) => value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const latency = (value: number | null | undefined, limited = false) => limited ? 'Unbounded' : value == null ? '—' : `${number(value)} ms`;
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
function setAllRoles(role: MstpDeviceRole) { devices.value.forEach(device => { device.role = role; }); }
function loadPreset() {
  Object.assign(settings, { baudRate: 38400, maxMaster: preset.value === 'sparse' ? 127 : 7,
    maxInfoFrames: preset.value === 'distributed' ? 1 : 10, confirmed: true,
    requestBytes: 20, responseBytes: 60, npduBytes: 2, replyDelayMs: 2, tokenUseDelayMs: 1,
    usageTimeoutMs: 20, durationSeconds: 60 });
  devices.value = Array.from({ length: 8 }, (_, index) => {
    const device = createDevice(preset.value === 'sparse' ? index * 8 : index);
    if (preset.value === 'sparse') { device.targetMac = index === 0 ? 8 : 0; device.pollsPerSecond = 100; }
    if (preset.value === 'distributed') { device.role = 'poller'; device.pollsPerSecond = 10; }
    if (preset.value === 'quiet') device.role = 'listener';
    return device;
  });
}
</script>

<style scoped>
.mstp-calculator { display: grid; gap: 1.3rem; min-width: 0; }
.mstp-heading, .mstp-device-heading { display: flex; align-items: start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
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
.mstp-actions { display: flex; gap: .5rem; }
.mstp-table-wrap { overflow-x: auto; border: 1px solid var(--border-color); border-radius: var(--radius-md); }
.mstp-device-table { border-collapse: collapse; width: 100%; min-width: 900px; }
th { text-align: left; color: var(--text-secondary); font-size: .75rem; font-weight: 500; white-space: nowrap; }
th, td { padding: .6rem; border-bottom: 1px solid var(--border-color); }
td:first-child { min-width: 140px; } td:nth-child(3) { min-width: 190px; }
td:nth-child(2), td:nth-child(4), td:nth-child(5), td:nth-child(6) { width: 100px; }
.mstp-completed { color: var(--secondary); font-family: var(--font-mono); text-align: right; }
.mstp-device-latency { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
.mstp-warning { color: var(--warning); }
.mstp-errors { background: var(--error-bg); color: var(--error); padding: 1rem; border-radius: var(--radius-md); }
.mstp-errors ul { margin: .6rem 0 0; padding-left: 1.3rem; }
.mstp-results { display: grid; gap: 1rem; }
.mstp-status { padding: .8rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md); font-size: .9rem; }
.mstp-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; }
.mstp-metrics > div { display: grid; gap: .5rem; padding: 1rem; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: var(--radius-md); }
.mstp-metrics span, .mstp-metrics small { color: var(--text-secondary); font-size: .75rem; }
.mstp-metrics strong { color: var(--primary); font: 600 1.5rem var(--font-mono); }
.mstp-budget-bar { display: flex; height: 18px; overflow: hidden; border-radius: var(--radius-sm); margin: .8rem 0; }
.mstp-budget-traffic { background: var(--primary); } .mstp-budget-token { background: var(--secondary); } .mstp-budget-pfm { background: var(--warning); }
.mstp-budget-legend { display: flex; flex-wrap: wrap; gap: 1rem; font-size: .8rem; margin-bottom: .8rem; }
.mstp-budget-legend span:nth-child(1) { color: var(--primary); } .mstp-budget-legend span:nth-child(2) { color: var(--secondary); } .mstp-budget-legend span:nth-child(3) { color: var(--warning); }
.mstp-assumptions p { margin-top: .8rem; color: var(--text-secondary); font-size: .85rem; line-height: 1.6; }
.mstp-assumptions a { color: var(--secondary); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 1000px) { .mstp-settings { grid-template-columns: 1fr; } .mstp-advanced .mstp-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 600px) { .mstp-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } .mstp-fields { grid-template-columns: 1fr; } .mstp-metrics strong { font-size: 1.15rem; } }
</style>
