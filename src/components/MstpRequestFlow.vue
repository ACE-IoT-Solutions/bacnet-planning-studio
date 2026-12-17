<template>
  <section class="request-flow" aria-labelledby="mstp-flow-heading">
    <div class="flow-heading"><div><h3 id="mstp-flow-heading">Simulated request outcomes</h3><p>Ribbon width represents work items in the displayed {{ queue.sampleSeconds.toFixed(2) }}-second sample.</p></div>
      <label>Traffic shown<select v-model="scope" aria-label="Request flow traffic"><option value="scheduled">Scheduled requests</option><option value="discovery">Generated I-Am</option><option value="all">All work</option></select></label>
    </div>
    <div class="flow-detail-controls">
      <label class="node-view">Source detail<select v-model="sourceDetail" aria-label="Request flow source detail"><option value="grouped">Grouped by ingress router</option><option value="external">Individual external sources</option></select></label>
      <label class="node-view">Destination detail<select v-model="allNodes" aria-label="Request flow node detail"><option :value="false">Representative groups</option><option :value="true">Individual active nodes</option></select></label>
    </div>
    <p v-if="sourceDetail === 'external'">External clients use their captured or configured identities and still share the ingress router’s queue. Unidentified traffic stays grouped by router; set an external source identity in its schedule to distinguish it. Generated I-Am stays with the transmitting station.</p>
    <p class="sankey-help">Hover or focus for details. Click/tap or press Enter to pin. Arrow keys browse elements; Escape clears inspection. Highlighting shows direct connections only.</p>
    <label class="sankey-search">Find a visible node or connection<input v-model="search" type="search" placeholder="Device, queue or outcome" aria-label="Search simulated flow elements"></label>
    <div v-if="search.trim()" class="sankey-search-results" aria-label="Simulated flow search results"><AppButton v-for="item in matches" :key="item.id" @click="pin(item.id)">{{ item.label }} · {{ item.value.toLocaleString() }}</AppButton><p v-if="!matches.length" role="status">No matching visible groups. Increase source/destination detail to expose individual devices.</p></div>
    <div v-if="flow.offered" class="sankey-chart-layout" :class="{'has-inspection':pinned}">
    <div class="flow-scroll" tabindex="0" role="region" aria-label="Request outcome flow diagram">
      <svg ref="diagramSvg" class="sankey-interactive" :viewBox="`0 0 ${graph.width} ${graph.height}`" role="group" :aria-label="description" @keydown="keydown">
        <text v-for="(label, i) in ['Request sources', 'Shared source queues', 'Dispatch / destination', 'Outcomes']" :key="label" :x="[24, 300, 590, 890][i]" y="24" class="heading">{{ label }}</text>
        <SankeyMark v-for="link in graph.links" :key="sankeyLinkKey(link.source,link.target,link.tone)" :id="sankeyLinkKey(link.source,link.target,link.tone)" kind="link" :interaction="interaction" :label="`${linkLabel(link)}: ${link.count.toLocaleString()} work items`">
          <path :d="link.path" :class="[link.tone,'sankey-visible-link']" />
          <path :d="link.path" class="sankey-hit-area" data-sankey-hit="true" />
        </SankeyMark>
        <SankeyMark v-for="node in graph.nodes" :key="node.id" :id="sankeyNodeKey(node.id)" kind="node" :interaction="interaction" :class="node.tone" :label="`${node.label}: ${node.count.toLocaleString()} work items`">
          <rect :x="node.x" :y="node.y" width="14" :height="node.height" />
          <rect :x="node.x - 8" :y="node.y" width="30" :height="Math.max(24,node.height)" style="fill:transparent;stroke:none;pointer-events:all" data-sankey-hit="true" />
          <text :x="node.x" :y="node.y - 8">{{ short(node.label) }} · {{ node.count.toLocaleString() }}</text>
        </SankeyMark>
      </svg>
    </div>
    <SankeyInspector :hover="hoverDetails" :pinned="pinnedDetails" :hover-id="hovered?.id" :pinned-id="pinned?.id" :point="point" :tooltip-id="tooltipId" @close="clear" />
    </div>
    <p v-else>No work offered for this traffic selection in the sample.</p>
    <details v-if="graph.links.length"><summary>View connection data</summary><div class="flow-scroll"><table><caption>Simulated connections · work-item attempts</caption><thead><tr><th>Source</th><th>Destination</th><th>Attempts</th><th>Outcome stream</th><th>Details</th></tr></thead><tbody><tr v-for="link in graph.links" :key="sankeyLinkKey(link.source,link.target,link.tone)"><th>{{ nodeName(link.source) }}</th><td>{{ nodeName(link.target) }}</td><td>{{ link.count.toLocaleString() }}</td><td>{{ mstpLinkMeaning(link,graph.nodes) }}</td><td><AppButton size="sm" :aria-label="`Inspect ${linkLabel(link)}`" @click="pin(sankeyLinkKey(link.source,link.target,link.tone))">Inspect</AppButton></td></tr></tbody></table></div></details>
    <div class="flow-labels"><div v-for="item in flow.outcomes" :key="item.key" :data-tone="item.tone"><strong>{{ item.count.toLocaleString() }}</strong><span>{{ item.label }}</span><small>{{ flow.offered ? (item.count / flow.offered * 100).toFixed(1) : '0.0' }}%</small></div></div>
    <table class="sr-only"><caption>{{ description }}</caption><thead><tr><th>Outcome</th><th>Count</th></tr></thead><tbody><tr v-for="item in flow.outcomes" :key="item.key"><th>{{ item.label }}</th><td>{{ item.count }}</td></tr></tbody></table>
    <table v-if="sourceDetail === 'external'" class="sr-only"><caption>External request sources by ingress queue</caption><thead><tr><th>External source</th><th>Ingress queue</th><th>Offered requests</th></tr></thead><tbody><tr v-for="link in externalSourceLinks" :key="`${link.source}-${link.target}`"><th>{{ nodeName(link.source) }}</th><td>{{ nodeName(link.target) }}</td><td>{{ link.count }}</td></tr></tbody></table>
    <p>Queues combine local and external demand at each source station. Queue-node counts are arrivals, including rejected work. Failures branch off where they occur. Each item has one outcome. In-flight expiry does not stop wire traffic or external forwarding. Who-Is completes when sent; I-Am outcomes are tracked separately. Scroll the chart to inspect large views.</p>
    <p v-if="queue.protocol === 'arc156'">ARC156 reply packets queue at their responder. A lost reply remains pending at the initiator until its application deadline, then appears as in-flight expiry. Response queue rejections are shown separately in device statistics.</p>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import AppButton from './AppButton.vue';
import SankeyMark from './SankeyMark.vue'
import SankeyInspector from './SankeyInspector.vue';
import { useSankeyInspection } from '../composables/useSankeyInspection';
import { inspectionTargets, sankeyNodeKey, sankeyLinkKey } from '../lib/sankey-inspection';
import { mstpInspection, mstpLinkMeaning } from '../lib/mstp-inspection';
import { mstpFlow, mstpFlowGraph, type FlowScope, type FlowSourceDetail, type MstpQueue } from '../lib/mstp-flow';
import type { MstpThroughputInput } from '../lib/mstp-throughput';
import { captureMstpDiagram } from '../lib/mstp-diagram-image';
const props = defineProps<{ queue: MstpQueue; input: MstpThroughputInput }>();
const allNodes = ref(false);
const scope = ref<FlowScope>('scheduled');
const sourceDetail = ref<FlowSourceDetail>('grouped');
const diagramSvg = ref<SVGSVGElement | null>(null);
function exportImage(theme: 'light' | 'dark') { return captureMstpDiagram(diagramSvg.value, theme, scope.value, allNodes.value, sourceDetail.value); }
defineExpose({ exportImage });
const graph = computed(() => mstpFlowGraph(props.queue, props.input, scope.value, allNodes.value, sourceDetail.value));
const nodeNames = computed(() => new Map(graph.value.nodes.map(n => [n.id, n.label])));
const targets = computed(() => inspectionTargets(graph.value.nodes,graph.value.links.map(link=>({...link,label:linkLabel(link)}))));
const flowLinks = computed(() => graph.value.links);
const interaction = useSankeyInspection(targets,flowLinks,diagramSvg)
const {hovered,pinned,point,tooltipId,search,matches,pin,clear,keydown} = interaction;
const details = (target: typeof hovered.value) => target ? mstpInspection(target,graph.value.nodes,graph.value.links,props.queue,props.input,scope.value) : null;
const hoverDetails = computed(() => details(hovered.value)), pinnedDetails = computed(() => details(pinned.value));
const externalSourceLinks = computed(() => graph.value.links.filter(l => l.source.startsWith('external-')));
function linkLabel(link: typeof graph.value.links[number]) { return `${nodeName(link.source)} → ${nodeName(link.target)} · ${mstpLinkMeaning(link,graph.value.nodes)}`; }
function nodeName(id: string) { return nodeNames.value.get(id) ?? id; }
function short(value: string) { return value.length > 29 ? `${value.slice(0, 27)}…` : value; }
const flow = computed(() => mstpFlow(props.queue, scope.value));
const description = computed(() => `${scope.value === 'scheduled' ? 'Scheduled requests' : scope.value === 'discovery' ? 'Generated I-Am' : 'All work'}: ${flow.value.offered} offered. ${flow.value.outcomes.map(d => `${d.label}: ${d.count}`).join('. ')}.${sourceDetail.value === 'external' ? ' External request sources shown individually.' : ''}`);
</script>
<style scoped>
.request-flow { padding: 1rem; border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); background: var(--ace-bg-panel); min-width: 0; }
.flow-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1rem; }
h3 { font: 700 1rem var(--font-heading); margin: 0; }
p { color: var(--ace-text-muted); font-size: .8rem; margin: .5rem 0; }
label { display: grid; gap: .4rem; font-size: .8rem; color: var(--ace-text-muted); }
.flow-detail-controls { display: flex; flex-wrap: wrap; gap: .75rem; }
.node-view { width: min(100%, 18rem); margin: .6rem 0; }
.flow-scroll { position: relative; overflow-x: auto; }
.flow-scroll:focus-visible { outline: 3px solid var(--ace-focus-border); outline-offset: 3px; }
svg { display: block; width: 100%; min-width: 1050px; }
table {width:100%;border-collapse:collapse;font-size:.8rem;}
th,td {text-align:left;padding:.5rem;border-bottom:1px solid var(--ace-border);}
summary {cursor:pointer;color:var(--ace-secondary);}
text { fill: var(--ace-text); font: 500 12px var(--font-heading); }
.heading { font-weight: 700; font-size: 15px; }
path { fill: var(--app-flow-neutral-fill); stroke: var(--ace-border-strong); stroke-width: .75; stroke-opacity: .65; }
path.good { fill: var(--app-flow-completed-fill); stroke: var(--ace-primary-border); }
path.bad { fill: var(--app-flow-failed-fill); stroke: var(--ace-danger-border); }
path.warning { fill: var(--app-flow-pending-fill); stroke: var(--ace-warning-border); }
path:hover { stroke-width: 1.25; stroke-opacity: 1; }
g rect { fill: var(--ace-secondary); }
g.good rect { fill: var(--ace-primary); stroke: var(--ace-primary-border); }
g.bad rect { fill: var(--ace-danger); stroke: var(--ace-danger-border); }
g.warning rect { fill: var(--app-flow-pending-fill); stroke: var(--ace-warning-border); }
.flow-labels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: .6rem; }
.flow-labels > div { display: grid; grid-template-columns: auto 1fr auto; align-items: baseline; gap: .5rem; font-size: .8rem; color: var(--ace-text); padding: .35rem .5rem; border-left: 3px solid var(--ace-primary-border); background: var(--ace-bg-panel); }
.flow-labels [data-tone='bad'] { border-color: var(--ace-danger-border); }.flow-labels [data-tone='warning'] { border-color: var(--ace-warning-border); }
small { color: var(--ace-text-muted); } strong { font-family: var(--font-mono); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
