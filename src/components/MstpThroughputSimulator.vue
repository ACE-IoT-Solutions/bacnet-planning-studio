<template>
  <section class="mstp-calculator glass-card" aria-labelledby="mstp-throughput-title">
    <div class="mstp-heading">
      <div><p class="eyebrow">MS/TP CAPACITY PLANNING</p><h2 id="mstp-throughput-title">APDU throughput simulator</h2>
        <p class="field-hint">Tune the trunk, assign device behavior, and estimate how much polling traffic it can carry.</p></div>
      <label>Scenario<select v-model="preset" @change="loadPreset"><option value="supervisor">Supervisor: 1 request/sec per device</option><option value="distributed">Every device polls</option><option value="sparse">Sparse MACs, busy supervisor</option><option value="quiet">All devices listening</option></select></label>
    </div>

    <div class="mstp-settings">
      <fieldset><legend>Trunk & token</legend><div class="mstp-fields">
        <label>Baud rate<select v-model.number="settings.baudRate"><option v-for="rate in baudRates" :key="rate" :value="rate">{{ rate.toLocaleString() }} bps</option></select></label>
        <label>Max Master<input v-model.number="settings.maxMaster" type="number" min="0" max="127"></label>
        <label>Default Max Info Frames<input v-model.number="settings.maxInfoFrames" type="number" min="1" max="255"></label>
        <label>Device count (including supervisor)<input :value="devices.length" aria-label="Device count" type="number" min="1" max="128" @change="resizeDevices"></label>
      </div></fieldset>
      <fieldset><legend>Application traffic</legend><div class="mstp-fields">
        <label>Exchange<select v-model="settings.confirmed"><option :value="true">Confirmed request + reply</option><option :value="false">Unconfirmed message</option></select></label>
        <label>Request APDU (bytes)<input v-model.number="settings.requestBytes" type="number" min="1" max="499"></label>
        <label>Response APDU (bytes)<input v-model.number="settings.responseBytes" type="number" min="1" max="499" :disabled="!settings.confirmed"></label>
        <label>Estimate window (seconds)<input v-model.number="settings.durationSeconds" type="number" min="1" max="86400"></label>
        <label>Queue depth / poller<input v-model.number="settings.queueDepth" aria-label="Queue depth per poller" type="number" min="1" max="1000"></label>
        <label>Transaction timeout (ms)<input v-model.number="settings.timeoutMs" aria-label="Transaction timeout" type="number" min="1" max="60000" :disabled="settings.timeoutScope === 'reply' && !settings.confirmed"></label>
        <label>Timeout scope<select v-model="settings.timeoutScope" aria-label="Timeout scope"><option value="transaction">Whole transaction, including queue wait</option><option value="reply">Reply wait after request transmission</option></select></label>
      </div></fieldset>
    </div>
    <details class="mstp-advanced"><summary>Advanced timing & encapsulation</summary><div class="mstp-fields">
      <label>NPDU header (bytes)<input v-model.number="settings.npduBytes" type="number" min="2" max="50"></label>
      <label>Reply delay (ms)<input v-model.number="settings.replyDelayMs" type="number" min="0" max="250" step="0.1" :disabled="!settings.confirmed"></label>
      <label>Token-use delay (ms)<input v-model.number="settings.tokenUseDelayMs" type="number" min="0" max="15" step="0.1"></label>
      <label>PFM timeout (ms)<input v-model.number="settings.usageTimeoutMs" type="number" min="20" max="100"></label>
    </div></details>

    <div v-if="!result.valid" class="mstp-errors" role="alert"><strong>Check the configuration</strong><ul><li v-for="error in result.errors" :key="error">{{ error }}</li></ul></div>
    <div v-else class="mstp-results" aria-live="polite">
      <p class="mstp-status" :class="{ 'mstp-warning': result.limited || result.queue.timedOut > 0 || result.queue.rejected > 0 }">{{ result.limited ? 'Demand exceeds the available token budget for one or more pollers; queues may reject or expire requests.' : result.offered === 0 ? 'Idle application traffic — token maintenance still runs.' : result.queue.timedOut > 0 || result.queue.rejected > 0 ? 'Requests were rejected or timed out with the configured queue settings.' : 'Configured polling demand fits the estimated token budget.' }}</p>
      <p v-for="poller in allTargetPollers" :key="poller.id" class="mstp-workload" :data-testid="`polling-workload-${poller.id}`">{{ poller.name }}: {{ deviceResult(poller.id)?.targetCount }} targets × {{ number(poller.pollsPerSecond) }} requests/sec/device = <strong>{{ number(deviceResult(poller.id)?.offered ?? 0) }} requests/sec total</strong>. Individual unicast requests share this poller’s queue and token budget.</p>
      <div class="mstp-metrics">
        <div><span>Completed transactions / sec</span><strong data-testid="completed-rate">{{ number(result.queue.completedPerSecond) }}</strong><small>{{ number(result.offered) }} offered / sec</small></div>
        <div><span>Loaded capacity / sec</span><strong>{{ number(result.capacity) }}</strong><small>All enabled pollers continuously backlogged</small></div>
        <div><span>Projected transactions in {{ number(settings.durationSeconds, 0) }} sec</span><strong>{{ number(result.queue.completedPerSecond * settings.durationSeconds, 0) }}</strong><small>Successful completion rate × estimate window</small></div>
        <div><span>APDUs / sec</span><strong>{{ number(result.queue.completedPerSecond * (settings.confirmed ? 2 : 1)) }}</strong><small>{{ settings.confirmed ? 'Successful request/reply APDUs only' : 'Successfully sent messages only' }}</small></div>
        <div><span>Reference token rotation</span><strong>{{ number(result.rotationMs) }} ms</strong><small>Unconstrained traffic model, including maintenance</small></div>
        <div><span>Unserved demand / sec</span><strong>{{ number(Math.max(0, result.offered - result.queue.completedPerSecond)) }}</strong><small>Rejected, expired, or still pending in the sample</small></div>
        <div><span>Average transaction latency*</span><strong data-testid="mean-latency">{{ latency(result.queue.meanLatencyMs) }}</strong><small>Successful completions only; includes queue wait</small></div>
        <div><span>Average queue + token wait*</span><strong>{{ latency(result.queue.meanWaitMs) }}</strong><small>Successful requests: ready to first request bit</small></div>
        <div><span>{{ settings.confirmed ? 'Request/reply time' : 'Message transmit time' }}</span><strong>{{ number(result.exchangeCompletionMs) }} ms</strong><small>First request bit to completion; excludes token wait</small></div>
        <div><span>Queue-full rejections</span><strong data-testid="queue-rejected">{{ number(result.queue.rejected, 0) }}</strong><small>New arrivals dropped when their waiting queue is full</small></div>
        <div><span>Timed-out requests</span><strong data-testid="queue-timeouts">{{ number(result.queue.timedOut, 0) }}</strong><small>Expired while queued or awaiting completion</small></div>
        <div><span>Peak queued / all pollers</span><strong data-testid="queue-peak">{{ number(result.queue.peakDepth, 0) }}</strong><small>{{ number(result.queue.meanDepth) }} average · {{ result.queue.waiting }} waiting at sample end</small></div>
      </div>
      <p class="field-hint">Queue sample: {{ number(result.queue.sampleSeconds) }} seconds, initially empty · {{ result.queue.offered }} offered · {{ result.queue.completed }} completed · {{ result.queue.rejected }} rejected · {{ result.queue.timedOut }} timed out · {{ result.queue.pending }} pending (including in flight). Queue limit is {{ settings.queueDepth }} waiting requests per poller, excluding in flight. {{ result.queue.projected ? 'Longer estimate windows project this sample’s successful completion rate.' : '' }} {{ result.queue.eventLimitReached ? 'The event budget shortened this sample; it may not represent sustained behavior.' : '' }}</p>
      <div class="mstp-budget">
        <h3>Reference rotation budget before queue limits</h3>
        <div class="mstp-budget-bar" role="img" :aria-label="`Traffic ${number(result.trafficMs)} ms, token handoff ${number(result.tokenMs + result.accessMs)} ms, maintenance ${number(result.maintenanceMs)} ms`">
          <span class="mstp-budget-traffic" :style="{ width: `${result.trafficMs / result.rotationMs * 100}%` }"></span>
          <span class="mstp-budget-token" :style="{ width: `${(result.tokenMs + result.accessMs) / result.rotationMs * 100}%` }"></span>
          <span class="mstp-budget-pfm" :style="{ width: `${result.maintenanceMs / result.rotationMs * 100}%` }"></span>
        </div>
        <div class="mstp-budget-legend"><span>● Exchanges & replies {{ number(result.trafficMs) }} ms</span><span>● Token handoff {{ number(result.tokenMs + result.accessMs) }} ms</span><span>● Poll For Master {{ number(result.maintenanceMs) }} ms</span></div>
        <p class="field-hint">{{ result.managerCount }} token holders · {{ result.emptyAddresses }} non-manager MAC slots through Max Master · {{ number(result.wireUtilization) }}% wire occupancy · {{ number(result.payloadBps / 1000) }} kbit/s APDU payload</p>
      </div>
    </div>
    <p class="field-hint">*Average latency is measured from request creation to the final reply bit (or final send bit for unconfirmed messages) in the queue simulation. Failed and pending requests are excluded; no successful completions shows —. Queue statistics cover the displayed sample, not a hardware measurement.</p>

    <div class="mstp-device-heading"><div><h3>Devices & polling demand</h3><p class="field-hint">Listeners still pass the token and answer requests. Responders answer requests without joining the token ring.</p></div>
      <div class="mstp-actions"><AppButton size="sm" @click="setAllRoles('poller')">All polling</AppButton><AppButton size="sm" @click="setAllRoles('listener')">All listening</AppButton></div>
    </div>
    <p class="field-hint">Scroll the table horizontally to see all settings and statistics.</p>
    <div class="mstp-table-wrap" role="region" aria-label="MS/TP device settings and statistics" tabindex="0"><table class="mstp-device-table">
      <caption class="sr-only">MS/TP device configuration, successful throughput, average completion latency, and finite queue statistics</caption>
      <thead><tr><th>Device</th><th>MAC</th><th>Behavior</th><th>Polling targets</th><th>Requests / target / sec</th><th>Info frames / token</th><th>Completed / sec</th><th>Avg completed latency*</th><th>Rejected / timed out</th><th>Queue now / peak</th></tr></thead>
      <tbody><tr v-for="(device, index) in devices" :key="device.id">
        <td><input v-model="device.name" :aria-label="`Device ${index + 1} name`"><small v-if="settings.confirmed && result.valid" class="mstp-row-hint">Successful replies: {{ number(incomingReplies.get(device.mac) ?? 0) }}/sec</small></td>
        <td><input v-model.number="device.mac" :aria-label="`Device ${index + 1} MAC`" type="number" min="0" :max="device.role === 'responder' ? 254 : 127"></td>
        <td><select v-model="device.role" :aria-label="`Device ${index + 1} behavior`"><option value="poller">Actively polling</option><option value="listener">Listening (token holder)</option><option value="responder">Responder (no token)</option></select></td>
        <td><div v-if="device.role === 'poller'" class="mstp-target-fields"><select v-model="device.targetMode" :aria-label="`Device ${index + 1} polling targets`"><option value="single">One MAC</option><option value="all">All other devices</option></select><input v-if="device.targetMode !== 'all'" v-model.number="device.targetMac" :aria-label="`Device ${index + 1} target MAC`" type="number" min="0" max="254"></div><span v-else class="mstp-inactive">—</span></td>
        <td><input v-model.number="device.pollsPerSecond" :aria-label="`Device ${index + 1} demand per second`" type="number" min="0" max="10000" step="0.1" :disabled="device.role !== 'poller'"><small v-if="device.role === 'poller' && result.valid" class="mstp-row-hint">{{ number(deviceResult(device.id)?.offered ?? 0) }} total/sec</small></td>
        <td><input :value="device.maxInfoFrames ?? ''" :placeholder="String(settings.maxInfoFrames)" :aria-label="`Device ${index + 1} Max Info Frames override`" type="number" min="1" max="255" :disabled="device.role !== 'poller'" @input="setOverride(device, $event)"></td>
        <td class="mstp-completed" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ result.valid ? number(queueDeviceResult(device.id)?.completedPerSecond ?? 0) : '—' }}</td>
        <td class="mstp-device-latency" :class="{ 'mstp-warning': deviceResult(device.id)?.limited }">{{ latency(queueDeviceResult(device.id)?.meanLatencyMs) }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.rejected ?? 0} / ${queueDeviceResult(device.id)?.timedOut ?? 0}` : '—' }}</td>
        <td class="mstp-queue-stat">{{ result.valid ? `${queueDeviceResult(device.id)?.waiting ?? 0} / ${queueDeviceResult(device.id)?.peakDepth ?? 0}` : '—' }}</td>
      </tr></tbody>
    </table></div>
    <p class="field-hint">The rate is initiated requests per second per target, not point count. “All other devices” excludes the poller itself and includes listeners, other pollers, and non-token responders. For example, 20 controllers × 1 request/sec means 20 requests/sec through one supervisor. One request can read several values; set the APDU sizes accordingly, or increase the rate for separate requests. Blank Info frames uses the trunk default. Each initiated request uses one frame from that token visit’s budget; immediate replies use neither device’s token budget and bypass the responder’s polling queue. Queue columns count waiting requests; the in-flight request is separate.</p>

    <details class="mstp-assumptions"><summary>How to interpret these estimates</summary>
      <p>One confirmed transaction means one request APDU and one immediate response APDU from the selected target. A reply uses the initiator’s token visit; it does not spend the target’s Info Frames budget. Listening devices can reply. Unconfirmed traffic counts sent messages and does not imply acknowledged delivery.</p>
      <p>The reference calculation assumes steady-state uniform demand. Both models use 8N1 framing, an 8-byte token frame, 10-byte data-frame overhead, and 40-bit turnaround. APDU byte counts include application headers; the configured NPDU header is added to each frame. Reply delay includes turnaround. Token-use delay has a 40-bit minimum. Periodic Poll For Master uses Npoll = 50 and amortized gap scans, following the primer model.</p>
      <p>*Queue statistics come from a deterministic event simulation with periodic polling arrivals, spread across pollers, initially empty FIFO queues, MAC-ordered token visits, and each poller’s Info Frames limit. All-device polling sends individual requests in round-robin MAC order, spaced evenly so each target receives the configured per-target rate. Every target shares the initiator’s one queue and token budget; adding targets does not add token holders beyond the configured devices. Queue depth limits waiting requests per poller; the in-flight request is separate. A full queue rejects the new arrival. Whole-transaction timeout starts at request creation and includes queue wait. Reply-only timeout starts at the last request bit and does not expire queued work; it has no effect on unconfirmed messages. Exact-deadline completions succeed. Expired requests are not retried; late replies still consume the modeled wire time.</p>
      <p>Average latency includes queue and token wait for successful completions only. Failed and pending requests are excluded, so read latency alongside rejection and timeout counts. Samples cover up to 60 seconds or 200,000 events for responsive updates; the actual sample length is shown. Longer requested windows project sample throughput, while queue counts and depths always describe the sample. The rotation budget remains an unconstrained analytical reference and does not incorporate queue limits or deadlines.</p>
      <p>Loaded capacity assumes the currently enabled pollers all have continuous work; it is not a guaranteed rate for every traffic mix. A single token holder uses an approximate virtual-visit maintenance cycle and sends no token to itself.</p>
      <p>Excludes startup discovery, lost tokens, line errors, retries, Reply Postponed, segmentation, extended frames, and unsolicited COV/alarm traffic. Response processing must fit the immediate-reply timing of the actual devices. Configure additional pollers to budget other initiated traffic. The same Max Master is assumed on every token holder.</p>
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
  usageTimeoutMs: 20, durationSeconds: 60, queueDepth: 100, timeoutMs: 3000, timeoutScope: 'transaction' as 'transaction' | 'reply' });
let nextId = 0;
const createDevice = (mac: number): MstpTrafficDevice => ({ id: nextId++, name: mac === 0 ? 'Supervisor' : `Controller ${mac}`,
  mac, role: mac === 0 ? 'poller' : 'listener', targetMac: mac === 0 ? 1 : 0, targetMode: mac === 0 ? 'all' : 'single', pollsPerSecond: 1, maxInfoFrames: null });
const devices = ref<MstpTrafficDevice[]>(Array.from({ length: 8 }, (_, index) => createDevice(index)));
const result = computed(() => calculateMstpThroughput({ ...settings, devices: devices.value }));
const allTargetPollers = computed(() => devices.value.filter(device => device.role === 'poller' && device.targetMode === 'all'));
const incomingReplies = computed(() => {
  const rates = new Map<number, number>();
  if (result.value.valid && settings.confirmed) {
    for (const target of result.value.queue.targets) rates.set(target.targetMac, (rates.get(target.targetMac) ?? 0) + target.completedPerSecond);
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
function setAllRoles(role: MstpDeviceRole) { devices.value.forEach(device => { device.role = role; }); }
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
}
</script>

<style scoped>
.mstp-calculator { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.3rem; min-width: 0; }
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
.mstp-workload { color: var(--text-secondary); font-size: .85rem; line-height: 1.5; }
.mstp-workload strong { color: var(--primary); }
.mstp-row-hint { display: block; color: var(--text-muted); font-size: .7rem; margin-top: .35rem; }
.mstp-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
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
.mstp-target-fields { display: grid; gap: .45rem; }
.mstp-inactive { color: var(--text-muted); }
.mstp-completed { color: var(--secondary); font-family: var(--font-mono); text-align: right; }
.mstp-queue-stat { font-family: var(--font-mono); text-align: right; white-space: nowrap; }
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
