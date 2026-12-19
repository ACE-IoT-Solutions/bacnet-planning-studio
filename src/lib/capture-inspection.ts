import { selectedCaptureFrames, type CaptureScope, type CaptureTraffic, type captureTrafficData } from './capture-analysis';
import type { DecodedCapture } from './mstp-capture';
import { inspectionShare, sankeyLinkKey, type SankeyInspectionDetails, type SankeyInspectionTarget } from './sankey-inspection';
export interface CaptureTimeRange { start:number;end:number }
export function captureTimeRange(decoded:DecodedCapture,scope:CaptureScope):CaptureTimeRange|null {
  const frames=selectedCaptureFrames(decoded,scope);let start=Infinity,end=-Infinity;
  for(const f of [...frames.serial,...frames.ip])if(f.time!==null&&Number.isFinite(f.time)){start=Math.min(start,f.time);end=Math.max(end,f.time);}
  return start===Infinity?null:{start,end};
}
export function captureInspection(target:SankeyInspectionTarget,traffic:CaptureTraffic[],data:ReturnType<typeof captureTrafficData>,range?:CaptureTimeRange|null):SankeyInspectionDetails {
  const rows=target.kind==='node'?data.nodes.find(n=>n.id===target.nodeId)?.rows:data.links.find(l=>sankeyLinkKey(l.source,l.target,l.tone)===target.id)?.rows;
  const members=(rows??[]).map(i=>traffic[i]);
  const facts = new Map<string, { label: string; value: string; count: number }>();
  let factsOmitted = members.some(r => r.factsOmitted);
  for (const row of members) for (const fact of row.facts ?? []) {
    const key = JSON.stringify([fact.label, fact.value]), old = facts.get(key);
    if (old) old.count += fact.count; else if (facts.size < 128) facts.set(key, { ...fact }); else factsOmitted = true;
  }
  const timed=members.reduce((sum,r)=>sum+(r.timestamped??0),0);
  const metrics=[{label:'Captured records',value:target.value.toLocaleString()},{label:'Share of displayed records',value:inspectionShare(target.value,data.total)}];
  if(range&&range.end>range.start&&timed)metrics.push({label:'Timestamped records / sec',value:(timed/(range.end-range.start)).toFixed(2)});
  metrics.push({label:'Records with timestamps',value:`${timed.toLocaleString()} / ${target.value.toLocaleString()}`});
  if(target.kind==='link'){
    const value=(id:string)=>data.nodes.find(n=>n.id===id)?.rows.reduce((n,i)=>n+traffic[i].count,0)??0;
    metrics.push({label:'Share of source node',value:inspectionShare(target.value,value(target.source!))},{label:'Share of destination node',value:inspectionShare(target.value,value(target.target!))});
  }
  const observed=members.filter(r=>r.firstSeen!==undefined);
  if(observed.length&&range){const first=observed.reduce((n,r)=>Math.min(n,r.firstSeen!),Infinity),last=observed.reduce((n,r)=>Math.max(n,r.lastSeen!),-Infinity);metrics.push({label:'First / last observed',value:`+${(first-range.start).toFixed(3)} / +${(last-range.start).toFixed(3)} s`});}
  return {title:target.label,context:'Observed capture records',metrics,
    protocolDetails: [...facts.values()].slice(0,24).map(f => ({ label: f.label, value: `${f.value} · ${f.count.toLocaleString()} records` })),
    notes:[target.kind==='link'?'Observed records for this source/category or category/destination connection.':'Observed records aggregated into this visible group.','Counts and shares follow the current capture filters and grouping. Rates use the decoded time span; unclassified records may have no timestamps.','Contributors below are observed source/category/destination tuples. They do not pair requests with responses or prove delivery success.',...(facts.size ? ['Protocol details are captured fields, with overlapping record counts. BVLC Result codes report control-operation results, not application delivery or packet loss.'] : []),...(facts.size>24||factsOmitted?['Protocol detail variants are limited; additional values were omitted from this inspection.']:[]),...(members.length>10?[`Showing the 10 largest of ${members.length} contributing traffic groups.`]:[])],
    breakdown:[...members].sort((a,b)=>b.count-a.count).slice(0,10).map(r=>({label:`${r.source} → ${r.category} → ${r.destination}`,value:r.count.toLocaleString()}))};
}
