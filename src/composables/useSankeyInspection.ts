import { computed, nextTick, onBeforeUnmount, ref, useId, watch, type Ref } from 'vue';
import { inspectionNeighborhood, type SankeyInspectionTarget } from '../lib/sankey-inspection';
export function useSankeyInspection(targets: Ref<SankeyInspectionTarget[]>, links: Ref<readonly {source:string;target:string;tone?:string}[]>, svg?:Ref<SVGSVGElement|null>) {
  const hoverId = ref<string | null>(null), pinnedId = ref<string | null>(null), focusId = ref<string | null>(null), search = ref('');
  let suppressFocus = false, pointerMode = true, scrollFrame = 0;
  const point = ref({x:0,y:0}), tooltipId = `${useId()}-sankey-tip`;
  const byId = computed(() => new Map(targets.value.map(t=>[t.id,t])));
  const hovered = computed(() => byId.value.get(hoverId.value ?? '') ?? null), pinned = computed(() => byId.value.get(pinnedId.value ?? '') ?? null);
  const active = computed(() => pinned.value ?? hovered.value);
  const neighbors = computed(() => inspectionNeighborhood(active.value,links.value));
  const matches = computed(() => { const q=search.value.trim().toLowerCase();return q ? targets.value.filter(t=>t.label.toLowerCase().includes(q)).slice(0,12):[]; });
  function clear() { const restore=pinnedId.value && typeof document!=='undefined' && document.activeElement?.closest('.sankey-inspector') ? pinnedId.value : null;hoverId.value=null;pinnedId.value=null;
    if(restore&&svg)void nextTick(()=>{for(const element of svg.value?.querySelectorAll<SVGElement>('[data-sankey-id]')??[])if(element.getAttribute('data-sankey-id')===restore){suppressFocus=true;element.focus({preventScroll:true});break;}});
  }
  function enter(id:string,event:PointerEvent|FocusEvent) {
    if ('pointerType' in event && event.pointerType==='touch') return;
    if(pinnedId.value){if(!('clientX' in event))focusId.value=id;return;}
    if (!('clientX' in event) && suppressFocus) { suppressFocus=false;focusId.value=id;return; }
    pointerMode = 'clientX' in event;
    hoverId.value=id;
    if ('clientX' in event) point.value={x:event.clientX,y:event.clientY};
    else {const r=(event.currentTarget as Element).getBoundingClientRect();point.value={x:r.left+r.width/2,y:r.top+Math.min(r.height,40)};focusId.value=id;}
  }
  function leave(id:string) {if(hoverId.value===id)hoverId.value=null;}
  function pin(id:string) {pinnedId.value=pinnedId.value===id?null:id;focusId.value=id;hoverId.value=null;}
  function tabIndex(id:string) {return id===(focusId.value??targets.value[0]?.id)?0:-1;}
  function state(id:string,kind:'node'|'link') {if(!active.value)return undefined;if(id===active.value.id)return 'selected';const related=kind==='node'?neighbors.value.nodes.has(byId.value.get(id)?.nodeId??''):neighbors.value.edges.has(id);return related?'related':'muted';}
  function keydown(event:KeyboardEvent) {
    const id=(event.target as Element).closest('[data-sankey-id]')?.getAttribute('data-sankey-id');
    if(!id)return;
    if(event.key==='Enter'||event.key===' '){event.preventDefault();pin(id);return;}
    const delta=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0;
    if(!delta&&!['Home','End'].includes(event.key))return;
    event.preventDefault();const index=targets.value.findIndex(t=>t.id===id);
    const next=event.key==='Home'?0:event.key==='End'?targets.value.length-1:(index+delta+targets.value.length)%targets.value.length;
    const target=targets.value[next];if(!target)return;focusId.value=target.id;
    const svg=(event.currentTarget as SVGSVGElement);
    for(const element of svg.querySelectorAll<SVGElement>('[data-sankey-id]'))if(element.getAttribute('data-sankey-id')===target.id){element.focus({preventScroll:true});element.scrollIntoView({block:'nearest',inline:'nearest'});break;}
  }
  function escape(event:KeyboardEvent) {if((event.target as Element)?.closest?.('dialog[open],[role=dialog]'))return;if(event.key==='Escape'&&(pinnedId.value||hoverId.value))clear();}
  function navigate(){hoverId.value=null;pinnedId.value=null;focusId.value=null;}
  function scroll() {
    if(!hoverId.value||scrollFrame)return;
    scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;if(!hoverId.value)return;
      if(!pointerMode){const element=document.activeElement;if(element instanceof Element&&svg?.value?.contains(element)){const r=element.getBoundingClientRect();point.value={x:r.left+r.width/2,y:r.top+Math.min(r.height,40)};}return;}
      const element=document.elementFromPoint(point.value.x,point.value.y)?.closest('[data-sankey-id]');
      const id=element?.getAttribute('data-sankey-id');hoverId.value=element&&svg?.value?.contains(element)&&id&&byId.value.has(id)?id:null;
    });
  }
  if(typeof window!=='undefined'){window.addEventListener('keydown',escape);window.addEventListener('scroll',scroll,true);window.addEventListener('resize',scroll);window.addEventListener('hashchange',navigate);}
  onBeforeUnmount(()=>{if(typeof window!=='undefined'){window.removeEventListener('keydown',escape);window.removeEventListener('scroll',scroll,true);window.removeEventListener('resize',scroll);window.removeEventListener('hashchange',navigate);if(scrollFrame)cancelAnimationFrame(scrollFrame);}});
  // Invalidate inspection rather than quietly reinterpreting a selection after data/filter changes.
  watch(targets,()=>{clear();focusId.value=null;});
  return {hovered,pinned,active,point,tooltipId,search,matches,enter,leave,pin,clear,tabIndex,state,keydown};
}
