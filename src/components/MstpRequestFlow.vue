<template>
  <section class="request-flow" aria-labelledby="mstp-flow-heading">
    <div class="flow-heading"><div><h3 id="mstp-flow-heading">Request outcomes</h3><p>Ribbon width represents work items in the displayed {{ queue.sampleSeconds.toFixed(2) }}-second sample.</p></div>
      <label>Traffic shown<select v-model="scope" aria-label="Request flow traffic"><option value="scheduled">Scheduled requests</option><option value="discovery">Generated I-Am</option><option value="all">All work</option></select></label>
    </div>
    <div class="flow-detail-controls">
      <label class="node-view">Source detail<select v-model="sourceDetail" aria-label="Request flow source detail"><option value="grouped">Grouped by ingress router</option><option value="external">Individual external sources</option></select></label>
      <label class="node-view">Destination detail<select v-model="allNodes" aria-label="Request flow node detail"><option :value="false">Representative groups</option><option :value="true">Individual active nodes</option></select></label>
    </div>
    <p v-if="sourceDetail === 'external'">External clients use their captured or configured identities and still share the ingress router’s queue. Unidentified traffic stays grouped by router; set an external source identity in its schedule to distinguish it. Generated I-Am stays with the transmitting station.</p>
    <div v-if="flow.offered" class="flow-scroll" tabindex="0" role="region" aria-label="Request outcome flow diagram">
      <svg ref="diagramSvg" :viewBox="`0 0 ${graph.width} ${graph.height}`" role="img" :aria-label="description">
        <text v-for="(label, i) in ['Request sources', 'Shared source queues', 'Dispatch / destination', 'Outcomes']" :key="label" :x="[24, 300, 590, 890][i]" y="24" class="heading">{{ label }}</text>
        <path v-for="(link, index) in graph.links" :key="index" :d="link.path" :class="link.tone"><title>{{ nodeName(link.source) }} → {{ nodeName(link.target) }}: {{ link.count.toLocaleString() }}</title></path>
        <g v-for="node in graph.nodes" :key="node.id" :class="node.tone">
          <rect :x="node.x" :y="node.y" width="14" :height="node.height" />
          <text :x="node.x" :y="node.y - 8"><title>{{ node.label }}: {{ node.count.toLocaleString() }}</title>{{ short(node.label) }} · {{ node.count.toLocaleString() }}</text>
        </g>
      </svg>
    </div>
    <p v-else>No work offered for this traffic selection in the sample.</p>
    <div class="flow-labels"><div v-for="item in flow.outcomes" :key="item.key" :data-tone="item.tone"><strong>{{ item.count.toLocaleString() }}</strong><span>{{ item.label }}</span><small>{{ flow.offered ? (item.count / flow.offered * 100).toFixed(1) : '0.0' }}%</small></div></div>
    <table class="sr-only"><caption>{{ description }}</caption><thead><tr><th>Outcome</th><th>Count</th></tr></thead><tbody><tr v-for="item in flow.outcomes" :key="item.key"><th>{{ item.label }}</th><td>{{ item.count }}</td></tr></tbody></table>
    <table v-if="sourceDetail === 'external'" class="sr-only"><caption>External request sources by ingress queue</caption><thead><tr><th>External source</th><th>Ingress queue</th><th>Offered requests</th></tr></thead><tbody><tr v-for="link in externalSourceLinks" :key="`${link.source}-${link.target}`"><th>{{ nodeName(link.source) }}</th><td>{{ nodeName(link.target) }}</td><td>{{ link.count }}</td></tr></tbody></table>
    <p>Queues combine local and external demand at each source station. Queue-node counts are arrivals, including rejected work. Failures branch off where they occur. Each item has one outcome. In-flight expiry does not stop wire traffic or external forwarding. Who-Is completes when sent; I-Am outcomes are tracked separately. Scroll the chart to inspect large views.</p>
    <p v-if="queue.protocol === 'arc156'">ARC156 reply packets queue at their responder. A lost reply remains pending at the initiator until its application deadline, then appears as in-flight expiry. Response queue rejections are shown separately in device statistics.</p>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { mstpFlow, mstpFlowGraph, type FlowScope, type FlowSourceDetail, type MstpQueue } from '../lib/mstp-flow';
import type { MstpThroughputInput } from '../lib/mstp-throughput';
import { captureMstpDiagram } from '../lib/mstp-diagram-image';
const props = defineProps<{ queue: MstpQueue; input: MstpThroughputInput }>();
const allNodes = ref(false);
const sourceDetail = ref<FlowSourceDetail>('grouped');
const diagramSvg = ref<SVGSVGElement | null>(null);
function exportImage(theme: 'light' | 'dark') { return captureMstpDiagram(diagramSvg.value, theme, scope.value, allNodes.value, sourceDetail.value); }
defineExpose({ exportImage });
const graph = computed(() => mstpFlowGraph(props.queue, props.input, scope.value, allNodes.value, sourceDetail.value));
const nodeNames = computed(() => new Map(graph.value.nodes.map(n => [n.id, n.label])));
const externalSourceLinks = computed(() => graph.value.links.filter(l => l.source.startsWith('external-')));
function nodeName(id: string) { return nodeNames.value.get(id) ?? id; }
function short(value: string) { return value.length > 29 ? `${value.slice(0, 27)}…` : value; }
const scope = ref<FlowScope>('scheduled');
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
svg { display: block; width: 100%; min-width: 1050px; }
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
