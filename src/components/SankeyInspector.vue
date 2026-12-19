<template>
  <Teleport to="body"><div v-if="hover && !pinned" :id="tooltipId" ref="tooltip" class="sankey-tooltip" role="tooltip" :style="position"><strong>{{ hover.title }}</strong><span>{{ hover.context }}</span><dl><template v-for="metric in hover.metrics.slice(0,4)" :key="metric.label"><dt>{{ metric.label }}</dt><dd>{{ metric.value }}</dd></template></dl><p v-if="hover.notes[0]">{{ hover.notes[0] }}</p><small>Click or press Enter to pin details.</small></div></Teleport>
  <Teleport to="body" :disabled="!compact"><aside v-if="pinned" class="sankey-inspector" :aria-labelledby="`${tooltipId}-pinned`">
    <div class="sankey-inspector-heading"><span>Pinned details</span><AppButton variant="quiet" aria-label="Close pinned flow details" @click="$emit('close')">Close</AppButton></div>
    <p class="sankey-pin-help">Select another element to replace this pin.</p><h4 :id="`${tooltipId}-pinned`">{{ pinned.title }}</h4><p>{{ pinned.context }}</p>
    <dl><template v-for="metric in pinned.metrics" :key="metric.label"><dt>{{ metric.label }}</dt><dd>{{ metric.value }}</dd></template></dl>
    <template v-if="pinned.protocolDetails?.length"><h5>Observed protocol details</h5><dl class="sankey-protocol-details"><template v-for="(fact,index) in pinned.protocolDetails" :key="index"><dt>{{ fact.label }}</dt><dd>{{ fact.value }}</dd></template></dl></template>
    <p v-for="note in pinned.notes" :key="note">{{ note }}</p>
    <template v-if="pinned.breakdown?.length"><h5>Contributors</h5><ul><li v-for="(row,index) in pinned.breakdown" :key="index"><span>{{ row.label }}</span><strong>{{ row.value }}</strong></li></ul></template>
  </aside></Teleport>
</template>
<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import AppButton from './AppButton.vue';
import type { SankeyInspectionDetails } from '../lib/sankey-inspection';
const props=defineProps<{hover:SankeyInspectionDetails|null;pinned:SankeyInspectionDetails|null;hoverId?:string;pinnedId?:string;point:{x:number;y:number};tooltipId:string}>();
defineEmits<{close:[]}>();
const media=typeof window!=='undefined'&&window.matchMedia?window.matchMedia('(max-width: 1000px)'):null;
const compact=ref(media?.matches??false);
const updateCompact=()=>compact.value=media?.matches??false;
onMounted(()=>media?.addEventListener('change',updateCompact));
onBeforeUnmount(()=>media?.removeEventListener('change',updateCompact));
const tooltip=ref<HTMLElement|null>(null),position=ref({left:'16px',top:'16px'});
watch(()=>[props.hover,props.point],async()=>{await nextTick();if(!tooltip.value)return;const r=tooltip.value.getBoundingClientRect();const left=Math.max(12,Math.min(props.point.x+16,innerWidth-r.width-12));const top=props.point.y+16+r.height<innerHeight?props.point.y+16:Math.max(12,props.point.y-r.height-12);position.value={left:`${left}px`,top:`${top}px`};},{immediate:true});
</script>
<style>
.sankey-chart-layout { display:grid;grid-template-columns:minmax(0,1fr);gap:1rem;align-items:start;min-width:0; }
.sankey-chart-layout.has-inspection {grid-template-columns:minmax(0,1fr) 320px;}
.sankey-inspector {position:sticky;top:1rem;max-height:calc(100dvh - 2rem);overflow:auto;min-width:0;padding:1rem;border:1px solid var(--ace-border-strong);border-radius:var(--ace-radius-md);background:var(--ace-bg-elevated);color:var(--ace-text);}
.sankey-inspector-heading {display:flex;align-items:center;justify-content:space-between;gap:.5rem;color:var(--ace-text-muted);font-size:.8rem;}
.sankey-inspector-heading .btn {flex:none;min-width:0;}
.sankey-inspector h4 {margin:.5rem 0;font:700 1rem var(--ace-font-heading);overflow-wrap:anywhere;}
.sankey-inspector h5 {margin:1rem 0 .5rem;}
.sankey-inspector p {font-size:.8rem;color:var(--ace-text-muted);line-height:1.6;overflow-wrap:anywhere;}
.sankey-inspector dl,.sankey-tooltip dl {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.4rem .75rem;font-size:.8rem;margin:.75rem 0;}
.sankey-inspector dt,.sankey-tooltip dt {color:var(--ace-text-muted);}
.sankey-inspector dd,.sankey-tooltip dd {margin:0;font-variant-numeric:tabular-nums;font-weight:700;}
.sankey-inspector .sankey-protocol-details {grid-template-columns:minmax(0,1fr);gap:.2rem;}
.sankey-protocol-details dt:not(:first-child) {margin-top:.5rem;}
.sankey-protocol-details dd {overflow-wrap:anywhere;font-weight:500;}
.sankey-inspector ul {list-style:none;padding:0;margin:0;}
.sankey-inspector li {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem;padding:.5rem 0;border-top:1px solid var(--ace-border);font-size:.78rem;overflow-wrap:anywhere;}
.sankey-tooltip {position:fixed;z-index:2000;pointer-events:none;width:min(340px,calc(100vw - 24px));box-sizing:border-box;padding:.85rem;border:1px solid var(--ace-border-strong);border-radius:var(--ace-radius-md);background:var(--ace-bg-elevated);color:var(--ace-text);box-shadow:var(--ace-shadow);font-family:var(--ace-font-body);}
.sankey-tooltip>strong,.sankey-tooltip>span {display:block;overflow-wrap:anywhere;}
.sankey-tooltip>span,.sankey-tooltip small,.sankey-tooltip p {color:var(--ace-text-muted);font-size:.75rem;}
.sankey-interactive [data-sankey-kind='link'][data-inspection='muted'] {opacity:.2;}
.sankey-interactive [data-sankey-kind='node'][data-inspection='muted']>rect {opacity:.25;}
.sankey-interactive [data-sankey-kind='node']:focus-visible>rect,.sankey-interactive [data-sankey-kind='node']:hover>rect {opacity:1;}
.sankey-interactive [data-sankey-id] {cursor:pointer;outline:none;}
.sankey-interactive [data-sankey-id]:focus-visible,.sankey-interactive [data-sankey-id]:hover {opacity:1;}
.sankey-interactive [data-sankey-id]:focus-visible>rect,.sankey-interactive [data-inspection='selected']>rect {stroke:var(--ace-focus-border);stroke-width:3;}
.sankey-interactive [data-sankey-id]:focus-visible>.sankey-visible-link,.sankey-interactive [data-inspection='selected']>.sankey-visible-link {stroke:var(--ace-focus-border);stroke-width:2;stroke-opacity:1;}
.sankey-interactive .sankey-hit-area {fill:transparent;stroke:transparent;stroke-width:8;pointer-events:stroke;}
.sankey-search {display:grid;gap:.4rem;font-size:.8rem;max-width:32rem;margin:.75rem 0;}
.sankey-search-results {display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0;}
.sankey-search-results .btn {flex:0 1 auto;min-width:0;text-align:left;}
.sankey-help {color:var(--ace-text-muted);font-size:.8rem;line-height:1.5;}
@media(max-width:1000px){.sankey-chart-layout.has-inspection{grid-template-columns:minmax(0,1fr);}.sankey-inspector{position:fixed;z-index:1000;left:1rem;right:1rem;bottom:1rem;top:auto;max-height:50dvh;box-shadow:var(--ace-shadow);}}
</style>
