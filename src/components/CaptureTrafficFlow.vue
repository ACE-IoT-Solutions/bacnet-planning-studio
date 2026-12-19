<template>
  <section class="capture-flow" aria-label="Observed packet traffic">
    <AceSankey :nodes="graph.nodes" :links="graph.links" :stages="stages" :title="`Captured traffic · ${graph.total.toLocaleString()} records`" description="Observed packets: source → traffic category → destination. Captured frames, not simulated requests or queue outcomes." unit="records" :show-summary="false" :describe="describe">
      <template #controls><label>Endpoint detail<select v-model.number="limit" aria-label="Capture endpoint detail"><option :value="15">Top 15 per side + others</option><option :value="50">Top 50 per side + others</option><option :value="500">Up to 500 per side + others</option></select></label></template>
      <p>{{ graph.sourceCount }} source groups · {{ graph.destinationCount }} destination groups. Smaller endpoints are grouped without losing counts. Mirrored capture interfaces may contain duplicate traffic.</p>
      <p>The chart aggregates each side of a category; ribbons do not correlate individual requests with replies. BACnet errors are captured protocol messages, not an estimate of packet loss or simulator failures.</p>
    </AceSankey>
    <table><caption>Observed traffic categories</caption><thead><tr><th>Category</th><th>Records</th><th>Share</th></tr></thead><tbody><tr v-for="category in graph.categories" :key="category.label"><th>{{ category.label }}</th><td>{{ category.count.toLocaleString() }}</td><td>{{ (category.count / graph.total * 100).toFixed(1) }}%</td></tr></tbody></table>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { captureInspection, type CaptureTimeRange } from '../lib/capture-inspection';
import type { SankeyInspectionTarget } from '../lib/sankey-inspection';
import AceSankey from './AceSankey.vue';
import { captureTrafficData, type CaptureTraffic } from '../lib/capture-analysis';
const props = defineProps<{ traffic: CaptureTraffic[]; timeRange?: CaptureTimeRange|null }>();
const limit = ref(15);
const stages = [{label:'Captured sources'}, {label:'Traffic categories'}, {label:'Captured destinations'}];
const graph = computed(() => captureTrafficData(props.traffic, limit.value));
function describe(target:SankeyInspectionTarget) { return captureInspection(target,props.traffic,graph.value,props.timeRange); }
</script>
<style scoped>
.capture-flow { min-width: 0; }
label { display: grid; gap: .5rem; font-size: .85rem; }
p { color: var(--ace-text-muted); line-height: 1.6; }
table { width: 100%; border-collapse: collapse; font-size: .85rem; margin-top: 1rem; }
caption { text-align: left; margin-bottom: .5rem; font-weight: 700; }
th, td { text-align: left; padding: .55rem; border-bottom: 1px solid var(--ace-border); overflow-wrap: anywhere; }
</style>
