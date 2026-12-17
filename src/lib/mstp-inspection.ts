import type { FlowNode,FlowLink,MstpQueue,FlowScope } from './mstp-flow';
import type { MstpThroughputInput } from './mstp-throughput';
import { inspectionShare,sankeyLinkKey,type SankeyInspectionDetails,type SankeyInspectionTarget } from './sankey-inspection';
const latency=(n:number|null)=>n===null?'—':`${n.toFixed(2)} ms`;
export function mstpLinkMeaning(link:Pick<FlowLink,'source'|'target'|'tone'>,nodes:FlowNode[]) {
  const names:Record<string,string>={rejected:'Queue full',expiredWaiting:'Expired while queued',pendingWaiting:'Pending in queue',completed:'Completed',expiredFlight:'Expired in flight',pendingFlight:'Pending in flight'};
  if(names[link.target])return names[link.target];
  if(nodes.find(n=>n.id===link.target)?.stage===2)return link.tone==='bad'?'Expired in flight':link.tone==='warning'?'Pending in flight':'Completed';
  return 'Offered work';
}
export function mstpInspection(target:SankeyInspectionTarget,nodes:FlowNode[],links:FlowLink[],queue:MstpQueue,input:MstpThroughputInput,scope:FlowScope):SankeyInspectionDetails {
  const node=nodes.find(n=>n.id===target.nodeId);
  const selectedLinks=target.kind==='link'?links.filter(l=>sankeyLinkKey(l.source,l.target,l.tone)===target.id):links.filter(l=>node?.stage===0?l.source===node.id:l.target===node?.id);
  const contributions=new Map<number,number>();
  for(const link of selectedLinks)for(const c of link.contributions)contributions.set(c.targetIndex,(contributions.get(c.targetIndex)??0)+c.count);
  const members=[...contributions].map(([index,count])=>({stat:queue.targets[index],count}));
  const total=nodes.filter(n=>n.stage===0).reduce((sum,n)=>sum+n.count,0);
  const metrics=[{label:'Work-item attempts',value:target.value.toLocaleString()},{label:'Share of selected offered work',value:inspectionShare(target.value,total)},{label:'Attempts / sample second',value:queue.sampleSeconds?(target.value/queue.sampleSeconds).toFixed(2):'—'}];
  if(target.kind==='link')metrics.push({label:'Share of source node',value:inspectionShare(target.value,nodes.find(n=>n.id===target.source)?.count??0)},{label:'Share of destination node',value:inspectionShare(target.value,nodes.find(n=>n.id===target.target)?.count??0)});
  const failed=target.tone==='bad'||target.tone==='warning';
  const completed=members.reduce((sum,m)=>sum+m.stat.completed,0);
  if(!failed)metrics.push({label:'Successful work latency',value:latency(completed?members.reduce((sum,m)=>sum+(m.stat.meanLatencyMs??0)*m.stat.completed,0)/completed:null)});
  if(node?.stage===1){const ids=new Set(members.map(m=>m.stat.sourceId)),queues=queue.devices.filter(d=>ids.has(d.id));metrics.push({label:'Physical waiting now (all work)',value:queues.reduce((sum,d)=>sum+d.waiting,0).toLocaleString()},{label:'Mean physical waiting (all work)',value:queues.reduce((sum,d)=>sum+d.meanDepth,0).toFixed(2)},{label:'Largest station queue peak',value:queues.reduce((n,d)=>Math.max(n,d.peakDepth),0).toLocaleString()},{label:'Waiting limit per station',value:String(input.queueDepth??100)});}
  let outcome=target.kind==='link'?target.target:node?.id;
  if(target.kind==='link'&&nodes.find(n=>n.id===target.target)?.stage===2)outcome=target.tone==='bad'?'expiredFlight':target.tone==='warning'?'pendingFlight':'completed';
  const explanations:Record<string,string>={rejected:'The waiting queue was full when these attempts arrived. This is a queue admission failure, not a measured wire error.',expiredWaiting:'These attempts reached their application deadline before dispatch. Other devices, load and outstanding-request limits can delay this queue.',expiredFlight:'These attempts were dispatched but did not complete before their application deadline. Expiry does not interrupt physical traffic already in flight.',pendingWaiting:'These attempts were still waiting at the end of the sample. Pending work is not automatically a failure.',pendingFlight:'These attempts were dispatched and unresolved when the sample ended. A longer sample may resolve them.',completed:'Confirmed work completes on its reply; Who-Is and I-Am complete on transmission. A discovery completion does not guarantee every device was discovered.'};
  const notes=[explanations[outcome??'']??'This shows simulated work-item flow, not a packet-capture count. Queue arrivals include rejected work; dispatch counts include only work that left the queue.',`Policy: ${input.timeoutMs??3000} ms ${input.timeoutScope==='reply'?'reply-wait':'whole-transaction'} timeout, up to ${input.retryCount??0} retries, ${input.maxOutstanding||'unlimited'} outstanding confirmed requests per physical source.`];
  if(queue.backoff?.suppressed)notes.push(`${queue.backoff.suppressed} scheduled polls were skipped by requester backoff before queue admission and are outside this diagram. Configured demand includes them.`);
  if(failed)notes.push('No successful-completion latency is reported for this failed or pending branch. Only dispatched confirmed requests retry; queue expiry is not retried.');
  else notes.push('Latency is the mean for successful work in the contributing streams; failed and pending work is excluded.');
  const offline=[...new Set(members.map(m=>input.devices.find(d=>d.mac===m.stat.targetMac)).filter(d=>d?.offline).map(d=>`${d!.name} (MAC ${d!.mac})`))];
  if(offline.length)notes.push(`Configured offline destinations in this cohort: ${offline.join(', ')}. This identifies configuration state, not a separate attribution of every queue failure.`);
  if(scope==='all')notes.push('All work includes generated I-Am as well as scheduled requests. Retry attempts count separately.');
  if(members.length>10)notes.push(`Showing the 10 largest of ${members.length} contributing streams.`);
  return {title:target.label,context:`Simulated ${scope==='all'?'all work':scope==='discovery'?'generated I-Am':'scheduled requests'} · ${queue.sampleSeconds.toFixed(2)} s sample`,metrics,notes,
    breakdown:members.sort((a,b)=>b.count-a.count).slice(0,10).map(({stat,count})=>({label:`${input.schedulers?.find(s=>String(s.id)===stat.schedulerId)?.name??'Polling'}${stat.service==='i-am'?' · generated I-Am':''} · ${input.devices.find(d=>d.id===stat.sourceId)?.name??stat.sourceId} → ${input.devices.find(d=>d.mac===stat.targetMac)?.name??`MAC ${stat.targetMac}`}`,value:count.toLocaleString()}))};
}
