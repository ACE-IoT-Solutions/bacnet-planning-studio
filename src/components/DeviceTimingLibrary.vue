<template>
  <details class="timing-library"><summary>Device timing library · {{ profiles.length }} profiles</summary>
    <p>Vendor specifications, field observations, and estimates are separate records. Unknown timing uses the trunk default. Statistics describe only the selected record, not all products from a vendor.</p>
    <div class="library-actions"><label>Profile<select v-model="selectedId" aria-label="Library profile"><option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.vendor }} · {{ p.model }}</option></select></label><AppButton size="sm" @click="addProfile">Add device profile</AppButton></div>
    <template v-if="selected">
      <div class="library-fields"><label>Vendor<input v-model="selected.vendor" maxlength="256"></label><label>Model<input v-model="selected.model" maxlength="256"></label><label>Supported link<select :value="selected.protocols.join(',')" @change="selected.protocols = ($event.target as HTMLSelectElement).value.split(',') as SerialProtocol[]"><option value="mstp">MS/TP</option><option value="arc156">ARC156</option><option value="mstp,arc156">Both</option></select></label><label>Product source<input v-model="selected.source" maxlength="2000"></label></div>
      <p>{{ selected.notes }} <a v-if="isUrl(selected.source)" :href="selected.source" target="_blank" rel="noopener noreferrer">Product documentation</a></p>
      <AppButton size="sm" @click="addRecord">Add timing record</AppButton>
      <p v-if="!selected.records.length">No verified service timing found in this survey. Assign the profile to document identity; processing uses the default until a timing record or override is supplied.</p>
      <article v-for="(r, index) in selected.records" :key="r.id" class="timing-record">
        <div class="library-fields">
          <label>Service<select v-model="r.service"><option value="read-property">ReadProperty</option><option value="read-property-multiple">ReadPropertyMultiple</option><option value="who-is">Who-Is / I-Am preparation</option><option value="write-property">WriteProperty (reference only)</option></select></label>
          <label>Link<select v-model="r.protocol"><option value="mstp">MS/TP</option><option value="arc156">ARC156</option></select></label>
          <label>Evidence<select v-model="r.evidence"><option value="specified">Vendor reported / specified</option><option value="observed">Observed samples</option><option value="estimate">Planning estimate</option></select></label>
          <label>Measurement basis<select v-model="r.basis"><option value="processing">Processing / reply-start delay</option><option value="packet-timestamps">Packet timestamp difference</option><option value="transaction">End-to-end transaction</option><option value="protocol-limit">Protocol limit (not processing)</option></select></label>
          <div><label :for="`timing-value-${r.id}`">Reported delay (ms)</label><NumberField :id="`timing-value-${r.id}`" v-model="r.valueMs" :aria-label="`Record ${index + 1} reported milliseconds`" :min="0" :max="60000" :precision="3" :step=".1" /></div>
          <label>Firmware / scope<input v-model="r.firmware" maxlength="256"></label><label>Observation / document date<input v-model="r.sampleDate" maxlength="256" placeholder="YYYY-MM-DD or unknown"></label><label>Evidence source<input v-model="r.source" maxlength="2000"></label>
        </div>
        <label>Samples (milliseconds, comma separated)<textarea :value="r.samplesMs.join(', ')" :aria-label="`Timing record ${index + 1} samples`" @change="setSamples(r, $event)"></textarea></label>
        <label>Conditions and limitations<textarea v-model="r.notes" maxlength="4000"></textarea></label>
        <p>{{ r.evidence }} · {{ r.basis }} · {{ timingStatistics(r).count }} samples · min {{ stat(r, 'minimum') }} · max {{ stat(r, 'maximum') }} · mean {{ stat(r, 'mean') }} · median {{ stat(r, 'median') }}.</p>
        <p v-if="r.basis !== 'processing'" class="timing-warning">Reference only: includes other timing components or protocol limits. It cannot be applied as processing delay.</p>
        <a v-if="isUrl(r.source)" :href="r.source" target="_blank" rel="noopener noreferrer">Timing evidence</a>
        <AppButton variant="quiet" size="sm" @click="selected.records.splice(index, 1)">Remove timing record</AppButton>
      </article>
    </template>
    <p v-if="sampleError" role="alert">{{ sampleError }}</p>
    <p>Public captures can include serialization, router delay, buffering and token wait. Packet timestamp differences remain reference-only unless their timestamp convention and processing boundary have been established. Profiles are included in simulation downloads.</p>
  </details>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import AppButton from './AppButton.vue';
import NumberField from './AceNumberInput.vue';
import { timingStatistics, type DeviceTimingProfile, type DeviceTimingRecord, type TimingStatistic, type SerialProtocol } from '../lib/device-timing';
const props = defineProps<{ profiles: DeviceTimingProfile[] }>();
const selectedId = ref(props.profiles[0]?.id ?? '');
const selected = computed(() => props.profiles.find(p => p.id === selectedId.value) ?? props.profiles[0]);
const sampleError = ref('');
const newId = () => globalThis.crypto?.randomUUID?.() ?? `timing-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const isUrl = (value: string) => /^https?:\/\//i.test(value);
const stat = (r: DeviceTimingRecord, s: TimingStatistic) => { const n = timingStatistics(r)[s]; return n === null ? 'unavailable' : `${n.toFixed(3)} ms`; };
function addProfile() { const p: DeviceTimingProfile = { id: `custom-${newId()}`, vendor: 'Custom', model: 'New device', protocols: ['mstp', 'arc156'], source: '', notes: '', records: [] }; props.profiles.push(p); selectedId.value = p.id; }
function addRecord() { selected.value?.records.push({ id: newId(), service: 'read-property', protocol: 'mstp', evidence: 'estimate', basis: 'processing', valueMs: 2, samplesMs: [], firmware: '', sampleDate: '', source: '', notes: 'User-entered planning estimate; replace with evidence when available.' }); }
function setSamples(record: DeviceTimingRecord, event: Event) {
  const raw = (event.target as HTMLTextAreaElement).value;
  const values = raw.trim() ? raw.split(/[,\s]+/).filter(Boolean).map(Number) : [];
  if (values.length > 10000 || values.some(n => !Number.isFinite(n) || n < 0 || n > 60000)) { sampleError.value = 'Samples must be 0–60,000 ms, with at most 10,000 samples per record.'; return; }
  record.samplesMs = values; sampleError.value = '';
}
</script>
<style scoped>
.timing-library { padding: 1rem; border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); }
summary { cursor: pointer; color: var(--ace-secondary); font-weight: 600; }
p { font-size: .8rem; color: var(--ace-text-muted); margin: .8rem 0; }
.library-actions { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; }.library-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: .8rem; margin: .8rem 0; }
label { display: grid; gap: .3rem; font-size: .75rem; color: var(--ace-text-muted); } input, select, textarea { min-width: 0; }
.timing-record { border-top: 1px solid var(--ace-border); padding-top: 1rem; margin-top: 1rem; }.timing-warning { color: var(--ace-warning-text); } a { color: var(--ace-secondary); font-size: .8rem; }
</style>
