<template>
  <section class="scheduler-section" :aria-label="showGroups ? 'Request schedulers' : 'Detailed schedules'">
    <div v-if="showGroups" class="scheduler-heading"><div><h3 id="mstp-scheduler-title">Request schedulers</h3><p>Combine independent workloads. Each source shares one queue and token budget across all its schedulers.</p></div>
      <div class="scheduler-actions"><AppButton size="sm" @click="$emit('add', 'read-property')">Add ReadProperty</AppButton><AppButton size="sm" @click="$emit('add', 'read-property-multiple')">Add ReadPropertyMultiple</AppButton><AppButton size="sm" @click="$emit('add', 'write-property')">Add WriteProperty</AppButton><AppButton size="sm" @click="$emit('add', 'who-is')">Add global Who-Is</AppButton></div>
    </div>
    <article v-for="group in captureGroups" :key="group.key" class="scheduler-card scheduler-group" :aria-label="group.name">
      <div class="scheduler-heading"><h4>{{ group.name }}</h4><AceToggle :model-value="group.members.every(s => s.enabled)" label="Enable group" @update:model-value="value => group.members.forEach(s => s.enabled = value)" /></div>
      <p>{{ group.members.length }} detailed schedules · {{ groupSummary(group).sources }} source station(s) · {{ groupSummary(group).destinations }} destination(s) · {{ groupSummary(group).enabled }} enabled</p>
      <p><strong>{{ groupSummary(group).requestsPerSecond.toFixed(2) }} requests/sec</strong> across this group in the {{ durationSeconds.toLocaleString(undefined, { maximumFractionDigits: 2 }) }}-second window · APDU sizes {{ groupSummary(group).requestBytes }} / {{ groupSummary(group).responseBytes }} bytes request/reply</p>
      <p class="scheduler-hint">Each schedule keeps its own source queue, targets, timing, frame sizes and discovery scope. One-off requests remain one-off.</p>
      <div v-if="results" class="scheduler-outcomes"><span>{{ groupResult(group).offered }} offered · {{ groupResult(group).completed }} completed · {{ groupResult(group).rejected }} rejected · {{ groupResult(group).timedOut }} timed out · {{ groupResult(group).pending }} pending</span></div>
      <details @toggle="setGroupOpen(group.key, ($event.target as HTMLDetailsElement).open)"><summary>Inspect or edit {{ group.members.length }} detailed schedules</summary>
        <MstpSchedulerEditor v-if="openGroups.has(group.key)" :show-groups="false" :duration-seconds="durationSeconds" :protocol="protocol" :schedulers="group.members" :devices="devices" :results="results" @remove="$emit('remove', $event)" />
      </details>
      <AppButton variant="quiet" size="sm" @click="group.members.forEach(s => delete s.captureGroup)">Ungroup into individual schedules</AppButton>
    </article>
    <p v-if="!schedulers.length">No schedulers: the bus has no application traffic. Add a scheduler or choose a scenario.</p>
    <p v-if="displaySchedulers.length > pageSize">Showing {{ page * pageSize + 1 }}–{{ Math.min((page + 1) * pageSize, displaySchedulers.length) }} of {{ displaySchedulers.length }} schedules. <AppButton size="sm" :disabled="page === 0" @click="page--">Previous</AppButton> <AppButton size="sm" :disabled="(page + 1) * pageSize >= displaySchedulers.length" @click="page++">Next</AppButton></p>
    <article v-for="(s, localIndex) in displaySchedulers.slice(page * pageSize, (page + 1) * pageSize)" :key="s.id" class="scheduler-card" :aria-label="`Scheduler ${page * pageSize + localIndex + 1}`">
      <div class="scheduler-heading"><label>Name<input v-model="s.name" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} name`"></label><AceToggle v-model="s.enabled" :label="`Enable scheduler ${page * pageSize + localIndex + 1}`" /><AppButton variant="quiet" size="sm" :aria-label="`Remove scheduler ${page * pageSize + localIndex + 1}`" @click="$emit('remove', s.id)">Remove</AppButton></div>
      <div class="scheduler-fields">
        <label>Service<select v-model="s.service" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} service`" @change="applyService(s)"><option v-for="(profile, key) in services" :key="key" :value="key">{{ profile.label }}</option></select></label>
        <label v-if="protocol !== 'arc156' && s.service !== 'who-is'">Reply mode<select v-model="s.replyMode" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} reply mode`"><option value="immediate">Immediate reply</option><option value="postponed">Reply Postponed → token queue</option></select></label>
        <label>Source endpoint<select v-model="s.sourceEndpoint" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} source endpoint`" @change="selectSource(s)"><option value="local">On this {{ protocol === 'arc156' ? 'ARC156' : 'MS/TP' }} trunk</option><option value="external">Externally routed</option></select></label>
        <label v-if="s.sourceEndpoint === 'external'">External source identity<input v-model="s.externalSourceLabel" maxlength="256" placeholder="Client IP:port or source name" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} external source identity`"></label>
        <label>{{ s.sourceEndpoint === 'external' ? 'Ingress router' : 'Source station' }}<select v-model.number="s.sourceId" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} source`" @change="refreshCaptureGroup(s)"><option v-for="device in sources(s)" :key="device.id" :value="device.id">{{ device.name }} · MAC {{ device.mac }}</option></select></label>
        <label v-if="s.service !== 'who-is'">Destination<select v-model="s.targetMode" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} targets`" @change="selectTarget(s)"><option value="all">All other {{ protocol === 'arc156' ? 'ARC156' : 'MS/TP' }} devices</option><option value="single">One trunk station</option><option value="external">Externally routed</option></select></label>
        <label v-if="s.service !== 'who-is' && s.targetMode !== 'all'">{{ s.targetMode === 'external' ? 'Egress router' : 'Target station' }}<select v-model.number="s.targetMac" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} target MAC`"><option v-for="device in destinations(s)" :key="device.id" :value="device.mac">{{ device.name }} · MAC {{ device.mac }}</option></select></label>
        <NumberField v-model="s.intervalSeconds" :label="`Scheduler ${page * pageSize + localIndex + 1} interval seconds`" :min=".01" :max="86400" :step=".1" :precision="3">{{ s.service === 'who-is' ? 'Broadcast interval (seconds)' : 'Interval per target (seconds)' }}</NumberField>
        <NumberField v-model="s.startSeconds" :label="`Scheduler ${page * pageSize + localIndex + 1} start seconds`" :min="0" :max="86400" :step=".1" :precision="3">Start offset (seconds)</NumberField>
        <div class="scheduler-runs"><label :for="`scheduler-runs-${s.id}`">Runs (blank = continuous)</label><AceNumberInput :id="`scheduler-runs-${s.id}`" v-model="s.runs" :aria-label="`Scheduler ${page * pageSize + localIndex + 1} runs`" :increment-label="`Increase scheduler ${page * pageSize + localIndex + 1} runs`" :decrement-label="`Decrease scheduler ${page * pageSize + localIndex + 1} runs`" :min="1" :max="1000000" :precision="0" /></div>
        <NumberField v-model="s.requestBytes" :label="`Scheduler ${page * pageSize + localIndex + 1} request bytes`" :min="1" :max="s.service === 'who-is' ? 495 : 499" :precision="0">Request APDU (bytes)</NumberField>
        <NumberField v-model="s.responseBytes" :label="`Scheduler ${page * pageSize + localIndex + 1} response bytes`" :min="1" :max="s.service === 'who-is' ? 495 : 499" :precision="0">{{ s.service === 'who-is' ? 'I-Am APDU (bytes)' : 'Response APDU (bytes)' }}</NumberField>
        <NumberField v-if="s.sourceEndpoint === 'external' || s.targetMode === 'external'" :model-value="s.routedNpduBytes ?? 12" @update:model-value="s.routedNpduBytes = $event" :label="`Scheduler ${page * pageSize + localIndex + 1} routed header bytes`" :min="2" :max="50" :precision="0">Routed NPDU estimate (bytes)</NumberField>
        <NumberField v-if="s.targetMode === 'external' && s.service !== 'who-is'" :model-value="s.externalReplyDelayMs ?? 10" @update:model-value="s.externalReplyDelayMs = $event" :label="`Scheduler ${page * pageSize + localIndex + 1} external reply delay`" :min="0" :max="protocol === 'arc156' || s.replyMode === 'postponed' ? 60000 : 250" :precision="1" :step="1">External round-trip delay (ms)</NumberField>
      </div>
      <label v-if="s.service === 'who-is' && s.whoIsReplyMacs !== undefined">Discovery responder MACs (comma separated; empty means none)<input :value="s.whoIsReplyMacs.join(', ')" @change="s.whoIsReplyMacs = ($event.target as HTMLInputElement).value.trim() ? ($event.target as HTMLInputElement).value.split(',').map(v => Number(v.trim())) : []"><AppButton variant="quiet" size="sm" @click="s.whoIsReplyMacs = undefined">Use all other token holders</AppButton></label>
      <p v-if="s.service === 'who-is'">One global broadcast per interval, followed by an I-Am queued by {{ s.whoIsReplyMacs === undefined ? 'each other token holder' : 'each selected responder (capture-derived identity filter)' }}. I-Am uses that device’s own Info Frames budget. Non-token responders require a discovery proxy, which is not modeled.</p>
      <p v-else>{{ targets(s) }} target(s) × {{ (1 / s.intervalSeconds).toFixed(3) }} requests/sec/target = <strong>{{ (targets(s) / s.intervalSeconds).toFixed(2) }} requests/sec</strong>. One run polls every target once, spaced across the interval.</p>
      <p class="scheduler-hint">Byte sizes are editable planning defaults, including APDU headers; encodings vary with object/property IDs, values, and RPM batch contents. NPDU and data-link overhead are added separately.</p>
      <p v-if="s.sourceEndpoint === 'external'">External requests enter the ingress router’s trunk queue and use its token budget. External network transport time is outside this ingress workload model.</p>
      <p v-if="s.targetMode === 'external' && s.service !== 'who-is'">The source sends to the egress router, which forwards externally. External round-trip delay adds to processing. {{ protocol === 'arc156' || s.replyMode === 'postponed' ? 'The queued reply queues on the router and spends its own token visit.' : 'The immediate MS/TP reply bypasses the router’s token budget.' }}</p>
      <div v-if="schedulerResult(s.id)" class="scheduler-outcomes" aria-live="polite">
        <span>{{ schedulerResult(s.id)!.offered }} offered · {{ schedulerResult(s.id)!.completed }} completed · {{ schedulerResult(s.id)!.rejected }} rejected · {{ schedulerResult(s.id)!.timedOut }} timed out · {{ schedulerResult(s.id)!.pending }} pending</span>
        <span>Successful request mean: {{ milliseconds(schedulerResult(s.id)!.meanLatencyMs) }} · mean queue wait: {{ milliseconds(schedulerResult(s.id)!.meanWaitMs) }}</span>
        <span v-if="s.service === 'who-is'">I-Am: {{ schedulerResult(s.id)!.discovery.sent }}/{{ schedulerResult(s.id)!.discovery.expected }} sent · {{ schedulerResult(s.id)!.discovery.rejected }} rejected · {{ schedulerResult(s.id)!.discovery.timedOut }} expired</span>
      </div>
    </article>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppButton from './AppButton.vue';
import AceToggle from './AceToggle.vue';
import AceNumberInput from './AceNumberInput.vue';
import NumberField from './primer/PrimerNumberField.vue';
import { MSTP_SERVICES, type MstpScheduler, type MstpService } from '../lib/mstp-schedulers';
import { groupCaptureSchedule, mstpWorkloadGroups, mstpWorkloadSummary, type MstpWorkloadGroup } from '../lib/mstp-workload-groups';
import type { MstpTrafficDevice } from '../lib/mstp-throughput';
import type { simulateMstpQueue } from '../lib/mstp-queue';
const props = withDefaults(defineProps<{ showGroups?: boolean; durationSeconds?: number; protocol?: 'mstp' | 'arc156'; schedulers: MstpScheduler[]; devices: MstpTrafficDevice[]; results?: ReturnType<typeof simulateMstpQueue>['schedulers'] }>(), { protocol: 'mstp', showGroups: true, durationSeconds: 60 });
defineEmits<{ add: [service: MstpService]; remove: [id: number] }>();
const services = MSTP_SERVICES;
const openGroups = ref(new Set<string>());
function setGroupOpen(key: string, open: boolean) { if (open) openGroups.value.add(key); else openGroups.value.delete(key); }
const captureGroups = computed(() => props.showGroups ? mstpWorkloadGroups(props.schedulers).filter(g => g.grouped) : []);
const displaySchedulers = computed(() => props.showGroups ? props.schedulers.filter(s => !s.captureGroup) : props.schedulers);
function groupSummary(group: MstpWorkloadGroup) { return mstpWorkloadSummary(group, props.devices, props.durationSeconds); }
function groupResult(group: MstpWorkloadGroup) {
  const ids = new Set(group.members.map(s => String(s.id)));
  return (props.results ?? []).filter(r => ids.has(r.id)).reduce((n, r) => ({ offered: n.offered + r.offered, completed: n.completed + r.completed, rejected: n.rejected + r.rejected, timedOut: n.timedOut + r.timedOut, pending: n.pending + r.pending }), { offered: 0, completed: 0, rejected: 0, timedOut: 0, pending: 0 });
}
const page = ref(0); const pageSize = 10;
watch(() => displaySchedulers.value.length, n => { page.value = Math.min(page.value, Math.max(0, Math.ceil(n / pageSize) - 1)); });
function applyService(s: MstpScheduler) {
  Object.assign(s, { requestBytes: services[s.service].requestBytes, responseBytes: services[s.service].responseBytes });
  if (s.service === 'who-is') s.targetMode = 'all';
  refreshCaptureGroup(s);
}
function sources(s: MstpScheduler) { return props.devices.filter(d => d.role === 'poller' && (s.sourceEndpoint !== 'external' || d.kind === 'router')); }
function destinations(s: MstpScheduler) { return props.devices.filter(d => d.id !== s.sourceId && (s.targetMode !== 'external' || d.kind === 'router')); }
function refreshCaptureGroup(s: MstpScheduler) { if (s.captureGroup) groupCaptureSchedule(s, props.devices); }
function selectSource(s: MstpScheduler) { refreshCaptureGroup(s); if (!sources(s).some(d => d.id === s.sourceId)) s.sourceId = sources(s)[0]?.id ?? -1; }
function selectTarget(s: MstpScheduler) { refreshCaptureGroup(s); if (!destinations(s).some(d => d.mac === s.targetMac)) s.targetMac = destinations(s)[0]?.mac ?? -1; }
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
