/** Semantic colors follow the host's ACE theme. */
export type SankeyTone = 'neutral' | 'success' | 'danger' | 'warning' | 'info'
export interface SankeyNode {
  id: string
  label: string
  /** Zero-based column index. Links must point to a later stage. */
  stage: number
  tone?: SankeyTone
}
export interface SankeyLink {
  source: string
  target: string
  value: number
  tone?: SankeyTone
}
export interface SankeyStage { label: string }
export interface SankeyLayoutNode extends SankeyNode {
  value: number
  x: number
  y: number
  height: number
}
export interface SankeyLayoutLink extends SankeyLink {
  sy: number
  ty: number
  height: number
  path: string
}

/** Deterministic, dependency-free layout adapted from BACnet Studio's request flow.
 * One scale applies to every ribbon; small bars receive padding, never wider flows.
 * Input order sets bar order. Stage-skipping links reserve a corridor above the
 * intervening columns so early outcomes cannot pass through unrelated bars.
 */
export function layoutSankey(nodes: readonly SankeyNode[], links: readonly SankeyLink[], stageCount: number) {
  const ids = new Map<string, SankeyNode>()
  for (const node of nodes) {
    if (ids.has(node.id)) throw new Error(`Duplicate Sankey node: ${node.id}`)
    if (!Number.isInteger(node.stage) || node.stage < 0 || node.stage >= stageCount) throw new Error(`Invalid stage for Sankey node: ${node.id}`)
    ids.set(node.id, node)
  }
  const incoming = new Map<string, number>(), outgoing = new Map<string, number>()
  const activeLinks = links.filter(link => {
    const source = ids.get(link.source), target = ids.get(link.target)
    if (!source || !target) throw new Error(`Unknown Sankey endpoint: ${link.source} → ${link.target}`)
    if (source.stage >= target.stage) throw new Error('Sankey links must point to a later stage')
    if (!Number.isFinite(link.value) || link.value < 0) throw new Error('Sankey values must be finite and nonnegative')
    return link.value > 0
  })
  for (const link of activeLinks) {
    incoming.set(link.target, (incoming.get(link.target) ?? 0) + link.value)
    outgoing.set(link.source, (outgoing.get(link.source) ?? 0) + link.value)
  }
  const values = new Map(nodes.map(n => [n.id, Math.max(incoming.get(n.id) ?? 0, outgoing.get(n.id) ?? 0)]))
  const total = nodes.reduce((sum, n) => sum + Math.max(0, (outgoing.get(n.id) ?? 0) - (incoming.get(n.id) ?? 0)), 0)
  const scale = total ? 270 / total : 0
  const result: SankeyLayoutNode[] = []
  const bypass = activeLinks.filter(l => ids.get(l.target)!.stage > ids.get(l.source)!.stage + 1)
  const bypassTargets = new Set(bypass.map(l => l.target))
  // Place bypass outcomes first, preserving input order within each column.
  const bottoms = new Map<number, number>()
  function place(node: SankeyNode, top: number) {
    const value = values.get(node.id) ?? 0
    if (!value) return
    const y = Math.max(top, bottoms.get(node.stage) ?? 70)
    const height = Math.max(24, value * scale)
    result.push({ ...node, value, x: 24 + node.stage * 280, y, height })
    bottoms.set(node.stage, y + height + 36)
  }
  for (const node of nodes) if (bypassTargets.has(node.id)) place(node, 70)
  let mainTop = 70
  for (let stage = 0; stage < stageCount; stage++) {
    let top = mainTop
    for (const link of bypass) {
      const source = ids.get(link.source)!, target = ids.get(link.target)!
      if (source.stage < stage && stage < target.stage) {
        const endpoints = result.filter(n => n.id === source.id || n.id === target.id)
        top = Math.max(top, ...endpoints.map(n => n.y + n.height + 36))
      }
    }
    mainTop = top
    for (const node of nodes) if (node.stage === stage && !bypassTargets.has(node.id)) place(node, top)
  }
  const byId = new Map(result.map(n => [n.id, n]))
  const usedOut = new Map<string, number>()
  const laidLinks: SankeyLayoutLink[] = activeLinks.map(link => {
    const source = byId.get(link.source)!
    const sy = source.y + (source.height - source.value * scale) / 2 + (usedOut.get(source.id) ?? 0)
    const height = link.value * scale
    usedOut.set(source.id, (usedOut.get(source.id) ?? 0) + height)
    return { ...link, sy, ty: 0, height, path: '' }
  })
  for (const target of result) {
    let ty = target.y + (target.height - target.value * scale) / 2
    for (const link of laidLinks.filter(l => l.target === target.id).sort((a, b) => a.sy - b.sy)) {
      link.ty = ty
      ty += link.height
    }
  }
  for (const link of laidLinks) {
    const sx = byId.get(link.source)!.x + 14, tx = byId.get(link.target)!.x, cx = (sx + tx) / 2
    const { sy, ty, height: h } = link
    link.path = `M ${sx} ${sy} C ${cx} ${sy} ${cx} ${ty} ${tx} ${ty} L ${tx} ${ty + h} C ${cx} ${ty + h} ${cx} ${sy + h} ${sx} ${sy + h} Z`
  }
  return { nodes: result, links: laidLinks, total, width: Math.max(560, stageCount * 280), height: Math.max(400, ...result.map(n => n.y + n.height + 32)) }
}
