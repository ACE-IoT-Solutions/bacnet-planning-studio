<template>
  <section class="offline-comparison" aria-label="Offline device comparison">
    <h3>Healthy-device freshness · {{ offline.length }} offline</h3>
    <p>Mark any number of devices offline in the device table. Their polling targets stay configured, so failed requests still spend time waiting and retrying.</p>
    <p v-if="input.devices.some(d => d.backoffMode === 'fixed')">Requester backoff: {{ queue.backoff.suppressed }} scheduled polls skipped before entering queues; {{ queue.backoff.activations }} cooldowns started. Skipped polls are excluded from the flow diagram and offered/outcome counts. Configured demand still includes them.</p>
    <template v-if="offline.length">
      <p>Offline: {{ offline.map(d => `${d.name} (MAC ${d.mac})`).join(', ') }}.</p>
      <p v-if="baseline?.valid">Same configuration and schedules: all online versus the selected {{ offline.length }} offline. Comparing reads to healthy devices from healthy sources only. {{ queue.retryAttempts }} retry attempts were offered to the source queues.</p>
      <p v-if="queue.eventLimitReached || baseline?.valid && baseline.queue.eventLimitReached" role="status">An event limit shortened a sample. Compare sample lengths before interpreting these results.</p>
      <div v-if="baseline?.valid" class="comparison-table" tabindex="0" role="region" aria-label="Healthy-device freshness summary">
        <table><thead><tr><th>Healthy reads</th><th>All online</th><th>{{ offline.length }} offline</th></tr></thead><tbody>
          <tr><th>Sample length</th><td>{{ baseline.queue.sampleSeconds.toFixed(2) }} s</td><td>{{ queue.sampleSeconds.toFixed(2) }} s</td></tr>
          <tr><th>Worst read's mean refresh age</th><td>{{ age(worst(baseRows, 'meanAgeMs')) }}</td><td>{{ age(worst(currentRows, 'meanAgeMs')) }}</td></tr>
          <tr><th>Worst read's 95th-percentile refresh age</th><td>{{ age(worst(baseRows, 'p95AgeMs')) }}</td><td>{{ age(worst(currentRows, 'p95AgeMs')) }}</td></tr>
          <tr><th>Longest observed refresh age</th><td>{{ age(worst(baseRows, 'maxAgeMs')) }}</td><td>{{ age(worst(currentRows, 'maxAgeMs')) }}</td></tr>
          <tr><th>Longest wait for first update</th><td>{{ age(worst(baseRows, 'unknownMs')) }}</td><td>{{ age(worst(currentRows, 'unknownMs')) }}</td></tr>
          <tr><th>Read streams never refreshed</th><td>{{ baseRows.filter(r => !r.updates).length }} / {{ baseRows.length }}</td><td>{{ currentRows.filter(r => !r.updates).length }} / {{ currentRows.length }}</td></tr>
        </tbody></table>
      </div>
      <p v-if="!currentRows.length">No enabled reads from healthy sources to healthy local devices are configured.</p>
      <details @toggle="expanded = ($event.target as HTMLDetailsElement).open"><summary>Individual healthy read streams</summary>
        <div v-if="expanded" class="comparison-table" tabindex="0" role="region" aria-label="Per-read freshness comparison"><table><thead><tr><th>Read / destination</th><th>All-online p95</th><th>Offline-case p95</th><th>Offline-case maximum</th><th>Successful updates</th><th>Time before first update</th></tr></thead><tbody>
          <tr v-for="row in currentRows.slice(0, limit)" :key="key(row)"><th>{{ name(row) }}</th><td>{{ age(baseIndex.get(key(row))?.p95AgeMs ?? null) }}</td><td>{{ age(row.p95AgeMs) }}</td><td>{{ age(row.maxAgeMs) }}</td><td>{{ row.updates }}</td><td>{{ (row.unknownMs / 1000).toFixed(2) }} s{{ !row.updates ? ' (entire sample)' : '' }}</td></tr>
        </tbody></table><AppButton v-if="currentRows.length > limit" size="sm" @click="limit += 100">Show more reads</AppButton></div>
      </details>
    </template>
    <p>Refresh age is time since the last successful read completed, not the sensor's sampling age. Before the first update it is unknown; mean/p95/max ages cover only observed time after that update. A stream never refreshed has no age estimate, so inspect that count as well. ReadProperty and ReadPropertyMultiple streams are tracked separately; writes and Who-Is do not refresh values.</p>
    <p>Devices are offline for the entire sample. The ring uses remaining online token holders; initial token-loss recovery is not modeled. Each requesting device defaults to no backoff. Fixed cooldown starts after its configured number of failed retry cycles to a destination; successful replies reset that failure history. Healthy devices that time out can also trigger it. New polls resume on their schedule after cooldown; queued work retains its deadlines. Outstanding requests share a limit per physical source (including external clients through one router). Set 1 to approximate serialized polling, or 0 for unlimited. Retry attempts are included in request/outcome totals; queue-expired requests are not retried. Samples cover at most 60 seconds, so long cooldowns may not end within the sample.</p>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import AppButton from './AppButton.vue';
import { calculateMstpThroughput, type MstpThroughputInput } from '../lib/mstp-throughput';
import type { MstpQueue } from '../lib/mstp-flow';
type Freshness = MstpQueue['freshness'][number];
const props = defineProps<{ input: MstpThroughputInput; queue: MstpQueue }>();
const expanded = ref(false), limit = ref(100);
const offline = computed(() => props.input.devices.filter(d => d.offline));
const baseline = computed(() => offline.value.length ? calculateMstpThroughput({ ...props.input, devices: props.input.devices.map(d => ({ ...d, offline: false })) }) : null);
const healthy = (row: Freshness) => props.input.devices.some(d => d.mac === row.targetMac && !d.offline) && props.input.devices.some(d => d.id === row.sourceId && !d.offline);
const currentRows = computed(() => props.queue.freshness.filter(healthy));
const baseRows = computed(() => baseline.value?.valid ? baseline.value.queue.freshness.filter(healthy) : []);
const key = (r: Freshness) => `${r.schedulerId}:${r.sourceId}:${r.targetMac}`;
const baseIndex = computed(() => new Map(baseRows.value.map(r => [key(r), r])));
function worst(rows: Freshness[], field: 'meanAgeMs' | 'p95AgeMs' | 'maxAgeMs' | 'unknownMs') { const values = rows.flatMap(r => r[field] === null ? [] : [r[field]!]); return values.length ? values.reduce((a, b) => Math.max(a, b)) : null; }
const age = (value: number | null) => value === null ? '—' : `${(value / 1000).toFixed(2)} s`;
function name(r: Freshness) { return `${props.input.schedulers?.find(s => String(s.id) === r.schedulerId)?.name ?? 'Read'} → ${props.input.devices.find(d => d.mac === r.targetMac)?.name ?? 'Device'} (MAC ${r.targetMac})`; }
</script>
<style scoped>
.offline-comparison { border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); padding: 1rem; margin: 1rem 0; background: var(--ace-bg-panel); min-width: 0; }
h3 { font: 700 1rem var(--font-heading); margin: 0; }
p { color: var(--ace-text-muted); font-size: .8rem; line-height: 1.6; }
.comparison-table { overflow-x: auto; }
.comparison-table:focus-visible { outline: 3px solid var(--ace-focus-border); outline-offset: 3px; }
table { border-collapse: collapse; width: 100%; font-size: .85rem; }
th, td { text-align: left; padding: .55rem; border-bottom: 1px solid var(--ace-border); }
summary { cursor: pointer; color: var(--ace-secondary); }
</style>
