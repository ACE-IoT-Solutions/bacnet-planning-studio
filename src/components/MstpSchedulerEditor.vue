<template>
  <section class="scheduler-section" aria-labelledby="mstp-scheduler-title">
    <div class="scheduler-heading"><div><h3 id="mstp-scheduler-title">Request schedulers</h3><p>Combine independent workloads. Each source shares one queue and token budget across all its schedulers.</p></div>
      <div class="scheduler-actions"><AppButton size="sm" @click="$emit('add', 'read-property')">Add ReadProperty</AppButton><AppButton size="sm" @click="$emit('add', 'read-property-multiple')">Add ReadPropertyMultiple</AppButton><AppButton size="sm" @click="$emit('add', 'who-is')">Add global Who-Is</AppButton></div>
    </div>
    <p v-if="!schedulers.length">No schedulers: the bus has no application traffic. Add a scheduler or choose a scenario.</p>
    <article v-for="(s, index) in schedulers" :key="s.id" class="scheduler-card" :aria-label="`Scheduler ${index + 1}`">
      <div class="scheduler-heading"><label>Name<input v-model="s.name" :aria-label="`Scheduler ${index + 1} name`"></label><AceToggle v-model="s.enabled" :label="`Enable scheduler ${index + 1}`" /><AppButton variant="quiet" size="sm" :aria-label="`Remove scheduler ${index + 1}`" @click="$emit('remove', s.id)">Remove</AppButton></div>
      <div class="scheduler-fields">
        <label>Service<select v-model="s.service" :aria-label="`Scheduler ${index + 1} service`" @change="applyService(s)"><option v-for="(profile, key) in services" :key="key" :value="key">{{ profile.label }}</option></select></label>
        <label>Source endpoint<select v-model="s.sourceEndpoint" :aria-label="`Scheduler ${index + 1} source endpoint`" @change="selectSource(s)"><option value="local">On this {{ protocol === 'arc156' ? 'ARC156' : 'MS/TP' }} trunk</option><option value="external">Externally routed</option></select></label>
        <label>{{ s.sourceEndpoint === 'external' ? 'Ingress router' : 'Source station' }}<select v-model.number="s.sourceId" :aria-label="`Scheduler ${index + 1} source`"><option v-for="device in sources(s)" :key="device.id" :value="device.id">{{ device.name }} · MAC {{ device.mac }}</option></select></label>
        <label v-if="s.service !== 'who-is'">Destination<select v-model="s.targetMode" :aria-label="`Scheduler ${index + 1} targets`" @change="selectTarget(s)"><option value="all">All other {{ protocol === 'arc156' ? 'ARC156' : 'MS/TP' }} devices</option><option value="single">One trunk station</option><option value="external">Externally routed</option></select></label>
        <label v-if="s.service !== 'who-is' && s.targetMode !== 'all'">{{ s.targetMode === 'external' ? 'Egress router' : 'Target station' }}<select v-model.number="s.targetMac" :aria-label="`Scheduler ${index + 1} target MAC`"><option v-for="device in destinations(s)" :key="device.id" :value="device.mac">{{ device.name }} · MAC {{ device.mac }}</option></select></label>
        <NumberField v-model="s.intervalSeconds" :label="`Scheduler ${index + 1} interval seconds`" :min=".01" :max="86400" :step=".1" :precision="3">{{ s.service === 'who-is' ? 'Broadcast interval (seconds)' : 'Interval per target (seconds)' }}</NumberField>
        <NumberField v-model="s.startSeconds" :label="`Scheduler ${index + 1} start seconds`" :min="0" :max="86400" :step=".1" :precision="3">Start offset (seconds)</NumberField>
        <div class="scheduler-runs"><label :for="`scheduler-runs-${s.id}`">Runs (blank = continuous)</label><AceNumberInput :id="`scheduler-runs-${s.id}`" v-model="s.runs" :aria-label="`Scheduler ${index + 1} runs`" :increment-label="`Increase scheduler ${index + 1} runs`" :decrement-label="`Decrease scheduler ${index + 1} runs`" :min="1" :max="1000000" :precision="0" /></div>
        <NumberField v-model="s.requestBytes" :label="`Scheduler ${index + 1} request bytes`" :min="1" :max="s.service === 'who-is' ? 495 : 499" :precision="0">Request APDU (bytes)</NumberField>
        <NumberField v-model="s.responseBytes" :label="`Scheduler ${index + 1} response bytes`" :min="1" :max="s.service === 'who-is' ? 495 : 499" :precision="0">{{ s.service === 'who-is' ? 'I-Am APDU (bytes)' : 'Response APDU (bytes)' }}</NumberField>
        <NumberField v-if="s.sourceEndpoint === 'external' || s.targetMode === 'external'" :model-value="s.routedNpduBytes ?? 12" @update:model-value="s.routedNpduBytes = $event" :label="`Scheduler ${index + 1} routed header bytes`" :min="2" :max="50" :precision="0">Routed NPDU estimate (bytes)</NumberField>
        <NumberField v-if="s.targetMode === 'external' && s.service !== 'who-is'" :model-value="s.externalReplyDelayMs ?? 10" @update:model-value="s.externalReplyDelayMs = $event" :label="`Scheduler ${index + 1} external reply delay`" :min="0" :max="protocol === 'arc156' ? 60000 : 250" :precision="1" :step="1">External round-trip delay (ms)</NumberField>
      </div>
      <p v-if="s.service === 'who-is'">One global broadcast per interval, followed by an I-Am queued by each other token holder. I-Am uses that device’s own Info Frames budget. Non-token responders require a discovery proxy, which is not modeled.</p>
      <p v-else>{{ targets(s) }} target(s) × {{ (1 / s.intervalSeconds).toFixed(3) }} requests/sec/target = <strong>{{ (targets(s) / s.intervalSeconds).toFixed(2) }} requests/sec</strong>. One run polls every target once, spaced across the interval.</p>
      <p class="scheduler-hint">Byte sizes are editable planning defaults, including APDU headers; encodings vary with object/property IDs, values, and RPM batch contents. NPDU and data-link overhead are added separately.</p>
      <p v-if="s.sourceEndpoint === 'external'">External requests enter the ingress router’s trunk queue and use its token budget. External network transport time is outside this ingress workload model.</p>
      <p v-if="s.targetMode === 'external' && s.service !== 'who-is'">The source sends to the egress router, which forwards externally. External round-trip delay adds to processing. {{ protocol === 'arc156' ? 'The ARC156 reply queues on the router and spends its own token visit.' : 'The immediate MS/TP reply bypasses the router’s token budget.' }}</p>
      <div v-if="schedulerResult(s.id)" class="scheduler-outcomes" aria-live="polite">
        <span>{{ schedulerResult(s.id)!.offered }} offered · {{ schedulerResult(s.id)!.completed }} completed · {{ schedulerResult(s.id)!.rejected }} rejected · {{ schedulerResult(s.id)!.timedOut }} timed out · {{ schedulerResult(s.id)!.pending }} pending</span>
        <span>Successful request mean: {{ milliseconds(schedulerResult(s.id)!.meanLatencyMs) }} · mean queue wait: {{ milliseconds(schedulerResult(s.id)!.meanWaitMs) }}</span>
        <span v-if="s.service === 'who-is'">I-Am: {{ schedulerResult(s.id)!.discovery.sent }}/{{ schedulerResult(s.id)!.discovery.expected }} sent · {{ schedulerResult(s.id)!.discovery.rejected }} rejected · {{ schedulerResult(s.id)!.discovery.timedOut }} expired</span>
      </div>
    </article>
  </section>
</template>
<script setup lang="ts">
import AppButton from './AppButton.vue';
import AceToggle from './AceToggle.vue';
import AceNumberInput from './AceNumberInput.vue';
import NumberField from './primer/PrimerNumberField.vue';
import { MSTP_SERVICES, type MstpScheduler, type MstpService } from '../lib/mstp-schedulers';
import type { MstpTrafficDevice } from '../lib/mstp-throughput';
import type { simulateMstpQueue } from '../lib/mstp-queue';
const props = withDefaults(defineProps<{ protocol?: 'mstp' | 'arc156'; schedulers: MstpScheduler[]; devices: MstpTrafficDevice[]; results?: ReturnType<typeof simulateMstpQueue>['schedulers'] }>(), { protocol: 'mstp' });
defineEmits<{ add: [service: MstpService]; remove: [id: number] }>();
const services = MSTP_SERVICES;
function applyService(s: MstpScheduler) {
  Object.assign(s, { requestBytes: services[s.service].requestBytes, responseBytes: services[s.service].responseBytes });
  if (s.service === 'who-is') s.targetMode = 'all';
}
function sources(s: MstpScheduler) { return props.devices.filter(d => d.role === 'poller' && (s.sourceEndpoint !== 'external' || d.kind === 'router')); }
function destinations(s: MstpScheduler) { return props.devices.filter(d => d.id !== s.sourceId && (s.targetMode !== 'external' || d.kind === 'router')); }
function selectSource(s: MstpScheduler) { if (!sources(s).some(d => d.id === s.sourceId)) s.sourceId = sources(s)[0]?.id ?? -1; }
function selectTarget(s: MstpScheduler) { if (!destinations(s).some(d => d.mac === s.targetMac)) s.targetMac = destinations(s)[0]?.mac ?? -1; }
function targets(s: MstpScheduler) { return s.targetMode === 'all' ? props.devices.filter(d => d.id !== s.sourceId).length : 1; }
function schedulerResult(id: number) { return props.results?.find(s => s.id === String(id)); }
function milliseconds(value: number | null) { return value === null ? '—' : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ms`; }
</script>
<style scoped>
.scheduler-section { display: grid; gap: 1rem; min-width: 0; }
.scheduler-heading { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; }
.scheduler-heading > * { min-width: 0; max-width: 100%; }
.scheduler-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
h3 { font: 700 1rem var(--font-heading); }
p { margin: .45rem 0; font-size: .8rem; color: var(--ace-text-muted); }
.scheduler-card { padding: 1rem; border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); background: var(--ace-bg-panel); }
.scheduler-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: .85rem; margin: 1rem 0; }
label:not(.ace-toggle) { display: grid; gap: .35rem; align-content: start; margin: 0; color: var(--ace-text-muted); font-size: .75rem; }
.scheduler-runs { gap: .3rem; }
.scheduler-outcomes { display: grid; gap: .3rem; padding-top: .75rem; margin-top: .75rem; border-top: 1px solid var(--ace-border); font: .75rem var(--font-mono); color: var(--ace-text); }
.scheduler-hint { color: var(--ace-text-subtle); font-size: .75rem; }
</style>
