<template>
  <section class="ace-sankey" :aria-labelledby="headingId">
    <header class="ace-sankey__header">
      <div><h3 :id="headingId">{{ title }}</h3><p v-if="description">{{ description }}</p></div>
      <div v-if="$slots.controls" class="ace-sankey__controls"><slot name="controls" /></div>
    </header>
    <template v-if="graph.links.length">
      <p class="sankey-help">Hover or focus for a quick summary. Click/tap or press Enter to pin details. Arrow keys browse chart elements; Escape clears inspection. Highlighting shows direct connections only.</p>
      <label class="sankey-search">Find a visible node or connection<input v-model="search" type="search" placeholder="Address, category or destination" aria-label="Search captured flow elements"></label>
      <div v-if="search.trim()" class="sankey-search-results" aria-label="Captured flow search results"><AppButton v-for="item in matches" :key="item.id" @click="pin(item.id)">{{ item.label }} · {{ formatValue(item.value) }}</AppButton><p v-if="!matches.length" role="status">No matching visible groups. Increase endpoint detail to expose smaller endpoints.</p></div>
      <div class="sankey-chart-layout" :class="{'has-inspection':pinned}">
      <div class="ace-sankey__scroll" tabindex="0" role="region" :aria-label="`${title} diagram. Scroll horizontally to see all stages.`">
        <svg ref="diagramSvg" class="sankey-interactive" :viewBox="`0 0 ${graph.width} ${graph.height}`" :style="{ minWidth: `${graph.width}px` }" role="group" :aria-labelledby="`${svgTitleId} ${svgDescriptionId}`" @keydown="keydown">
          <title :id="svgTitleId">{{ title }}</title>
          <desc :id="svgDescriptionId">{{ description }} Ribbon widths represent {{ unit }}. Full connection values are available in the data table below.</desc>
          <text v-for="(stage, index) in stages" :key="index" :x="24 + index * 280" y="28" class="ace-sankey__stage">{{ stage.label }}</text>
          <SankeyMark v-for="link in graph.links" :key="sankeyLinkKey(link.source,link.target,link.tone)" :id="sankeyLinkKey(link.source,link.target,link.tone)" kind="link" :interaction="interaction" :label="`${nodeLabel(link.source)} → ${nodeLabel(link.target)}: ${formatValue(link.value)} ${unit}`">
            <path :d="link.path" class="ace-sankey__ribbon sankey-visible-link" :data-tone="link.tone || 'neutral'" />
            <path :d="link.path" class="sankey-hit-area" data-sankey-hit="true" />
          </SankeyMark>
          <SankeyMark v-for="node in graph.nodes" :key="node.id" :id="sankeyNodeKey(node.id)" kind="node" :interaction="interaction" :data-tone="node.tone || 'neutral'" :label="`${shorten(node.label)} · ${formatValue(node.value)} ${unit}${shorten(node.label) !== node.label ? `; ${node.label}` : ''}`">
            <rect :x="node.x" :y="node.y" width="14" :height="node.height" rx="3" />
            <rect :x="node.x - 8" :y="node.y" width="30" :height="Math.max(24,node.height)" style="fill:transparent;stroke:none;pointer-events:all" data-sankey-hit="true" />
            <text :x="node.x" :y="node.y - 10" class="ace-sankey__label">{{ shorten(node.label) }} · {{ formatValue(node.value) }}</text>
          </SankeyMark>
        </svg>
      </div>
      <SankeyInspector :hover="hoverDetails" :pinned="pinnedDetails" :hover-id="hovered?.id" :pinned-id="pinned?.id" :point="point" :tooltip-id="tooltipId" @close="clear" />
      </div>
      <ul v-if="showSummary && outcomes.length" class="ace-sankey__outcomes" aria-label="Final outcomes">
        <li v-for="node in outcomes" :key="node.id" :data-tone="node.tone || 'neutral'">
          <strong>{{ formatValue(node.value) }}</strong><span>{{ node.label }}</span><small>{{ percent(node.value) }}</small>
        </li>
      </ul>
      <details class="ace-sankey__data">
        <summary>View connection data</summary>
        <div class="ace-sankey__table-scroll"><table>
          <caption>{{ title }} — {{ unit }}</caption>
          <thead><tr><th scope="col">Source</th><th scope="col">Destination</th><th scope="col">Value</th><th scope="col">Details</th></tr></thead>
          <tbody><tr v-for="(link, index) in graph.links" :key="index"><th scope="row">{{ nodeLabel(link.source) }}</th><td>{{ nodeLabel(link.target) }}</td><td>{{ formatValue(link.value) }}</td><td><AppButton size="sm" :aria-label="`Inspect ${nodeLabel(link.source)} to ${nodeLabel(link.target)}`" @click="pin(sankeyLinkKey(link.source,link.target,link.tone))">Inspect</AppButton></td></tr></tbody>
        </table></div>
      </details>
    </template>
    <p v-else class="ace-sankey__empty" role="status"><slot name="empty">{{ emptyMessage }}</slot></p>
    <footer v-if="$slots.default" class="ace-sankey__footer"><slot /></footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import SankeyMark from './SankeyMark.vue'
import SankeyInspector from './SankeyInspector.vue'
import AppButton from './AppButton.vue'
import { useSankeyInspection } from '../composables/useSankeyInspection'
import { inspectionTargets, inspectionShare, sankeyNodeKey, sankeyLinkKey, type SankeyInspectionDetails, type SankeyInspectionTarget } from '../lib/sankey-inspection'
import { layoutSankey, type SankeyNode, type SankeyLink, type SankeyStage } from '../lib/sankey'
const props = withDefaults(defineProps<{
  describe?: (target:SankeyInspectionTarget) => SankeyInspectionDetails
  nodes: readonly SankeyNode[]
  links: readonly SankeyLink[]
  stages: readonly SankeyStage[]
  title?: string
  description?: string
  unit?: string
  showSummary?: boolean
  emptyMessage?: string
  formatValue?: (value: number) => string
}>(), {
  title: 'Flow outcomes', description: '', unit: 'items', showSummary: true,
  emptyMessage: 'No flow data for this selection.',
  formatValue: (value: number) => value.toLocaleString(),
})
const diagramSvg = ref<SVGSVGElement | null>(null)
defineExpose({ getSvgElement: () => diagramSvg.value })
const id = useId()
const headingId = `${id}-heading`, svgTitleId = `${id}-title`, svgDescriptionId = `${id}-description`
const graph = computed(() => layoutSankey(props.nodes, props.links, props.stages.length))
const targets = computed(() => inspectionTargets(graph.value.nodes,graph.value.links))
const flowLinks = computed(() => graph.value.links)
const interaction = useSankeyInspection(targets,flowLinks,diagramSvg)
const {hovered,pinned,point,tooltipId,search,matches,pin,clear,keydown} = interaction
function details(target:SankeyInspectionTarget|null) { return target ? props.describe?.(target) ?? {title:target.label,context:props.unit,metrics:[{label:props.unit,value:props.formatValue(target.value)},{label:'Share of displayed flow',value:inspectionShare(target.value,graph.value.total)}],notes:['Highlighting shows direct connections, not correlated end-to-end transactions.']} : null }
const hoverDetails = computed(() => details(hovered.value)), pinnedDetails = computed(() => details(pinned.value))
const labels = computed(() => new Map(props.nodes.map(node => [node.id, node.label])))
const outcomes = computed(() => {
  const sources = new Set(graph.value.links.map(link => link.source))
  return graph.value.nodes.filter(node => !sources.has(node.id))
})
function nodeLabel(id: string) { return labels.value.get(id) ?? id }
function shorten(value: string) { return value.length > 25 ? `${value.slice(0, 23)}…` : value }
function percent(value: number) { return `${(graph.value.total ? value / graph.value.total * 100 : 0).toFixed(1)}%` }
</script>

<style scoped>
.ace-sankey { min-width: 0; display: grid; gap: 1rem; padding: 1.2rem; border: 1px solid var(--ace-border); border-radius: var(--ace-radius-lg); background: var(--ace-bg-elevated); color: var(--ace-text); font-family: var(--ace-font-body); }
.ace-sankey__header { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: 1rem; }
h3 { margin: 0; font: 700 1.2rem var(--ace-font-heading); }
p { margin: .4rem 0 0; color: var(--ace-text-muted); font-size: .85rem; }
.ace-sankey__controls { display: flex; flex-wrap: wrap; gap: .75rem; }
.ace-sankey__scroll, .ace-sankey__table-scroll { overflow-x: auto; min-width: 0; }
.ace-sankey__scroll { border: 1px solid var(--ace-border); border-radius: var(--ace-radius-md); background: var(--ace-bg-panel); }
.ace-sankey__scroll:focus-visible, summary:focus-visible { outline: 3px solid var(--ace-focus-border); outline-offset: 3px; }
svg { display: block; width: 100%; }
text { fill: var(--ace-text); font: 600 12px var(--ace-font-heading); }
.ace-sankey__stage { fill: var(--ace-text-muted); font-size: 15px; font-weight: 700; }
.ace-sankey__label { paint-order: stroke; stroke: var(--ace-bg-panel); stroke-width: 4px; stroke-linejoin: round; }
[data-tone] { --flow-color: var(--ace-secondary); }
[data-tone='success'] { --flow-color: var(--ace-primary-text); }
[data-tone='danger'] { --flow-color: var(--ace-danger-text); }
[data-tone='warning'] { --flow-color: var(--ace-warning-text); }
[data-tone='info'] { --flow-color: var(--ace-secondary); }
.ace-sankey__ribbon { fill: var(--flow-color); fill-opacity: .24; stroke: var(--flow-color); stroke-opacity: .5; stroke-width: .75; }
.ace-sankey__ribbon:hover { fill-opacity: .4; stroke-opacity: 1; }
rect { fill: var(--flow-color); }
.ace-sankey__outcomes { list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: .6rem; margin: 0; padding: 0; }
li { display: grid; grid-template-columns: auto 1fr auto; align-items: baseline; gap: .5rem; border: 1px solid var(--ace-border); border-left: 3px solid var(--flow-color); border-radius: var(--ace-radius-sm); padding: .65rem; font-size: .8rem; }
strong { font-variant-numeric: tabular-nums; font: 700 1.1rem var(--ace-font-heading); }
small, .ace-sankey__footer { color: var(--ace-text-muted); font-size: .8rem; }
summary { cursor: pointer; color: var(--ace-secondary); font-size: .85rem; width: fit-content; }
table { border-collapse: collapse; width: 100%; margin-top: .75rem; text-align: left; font-size: .85rem; }
caption { text-align: left; color: var(--ace-text-muted); padding-bottom: .5rem; }
th, td { border-bottom: 1px solid var(--ace-border); padding: .55rem; }
th:last-child, td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
.ace-sankey__empty { padding: 2rem 1rem; margin: 0; text-align: center; background: var(--ace-bg-panel); border-radius: var(--ace-radius-md); }
</style>
