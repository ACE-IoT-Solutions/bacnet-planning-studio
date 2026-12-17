import { describe, expect, it } from 'vitest';
import { inspectionTargets, inspectionNeighborhood, sankeyLinkKey, sankeyNodeKey } from './sankey-inspection';
import { captureTraffic, captureTrafficData } from './capture-analysis';
import { captureInspection, captureTimeRange } from './capture-inspection';
import { calculateMstpThroughput, type MstpThroughputInput } from './mstp-throughput';
import { createMstpScheduler } from './mstp-schedulers';
import { mstpFlowGraph } from './mstp-flow';
import { mstpInspection } from './mstp-inspection';
describe('Sankey investigation details',()=>{
  it('highlights direct connections without fabricating a path through an aggregate category',()=>{
    const nodes=['clientA','category','clientB','deviceA','deviceB'].map(id=>({id,label:id,value:1}));
    const links=[{source:'clientA',target:'category',value:1},{source:'clientB',target:'category',value:1},{source:'category',target:'deviceA',value:1},{source:'category',target:'deviceB',value:1}];
    const targets=inspectionTargets(nodes,links);
    const source=targets.find(t=>t.id===sankeyNodeKey('clientA'))!,near=inspectionNeighborhood(source,links);
    expect([...near.nodes].sort()).toEqual(['category','clientA']);expect(near.edges.size).toBe(1);
    const link=targets.find(t=>t.id===sankeyLinkKey('category','deviceA'))!,selected=inspectionNeighborhood(link,links);
    expect([...selected.nodes].sort()).toEqual(['category','deviceA']);expect(selected.edges.size).toBe(1);
  });
  it('uses exact captured contributors, timestamps and denominators, including grouped endpoints',()=>{
    const decoded={decoder:'test',version:'1',totalPackets:4,invalidPackets:0,unsupportedPackets:0,interfaces:[{id:0,linkType:165}],frames:[
      {interface:0,time:10,type:5,source:1,destination:2,length:20,kind:'request' as const,service:12},
      {interface:0,time:12,type:5,source:1,destination:2,length:20,kind:'request' as const,service:12},
      {interface:0,time:14,type:5,source:3,destination:2,length:20,kind:'request' as const,service:12},
      {interface:0,time:15,type:6,source:2,destination:1,length:30,kind:'reply' as const,service:12} ]};
    const traffic=captureTraffic(decoded),data=captureTrafficData(traffic,1),range=captureTimeRange(decoded,'all');
    const targets=inspectionTargets(data.nodes.map(n=>({...n,value:n.rows.reduce((sum,i)=>sum+traffic[i].count,0)})),data.links);
    const other=targets.find(t=>t.kind==='node'&&t.label==='Other sources')!;
    const details=captureInspection(other,traffic,data,range);
    expect(details.metrics).toContainEqual({label:'Captured records',value:'2'});
    expect(details.metrics).toContainEqual({label:'Share of displayed records',value:'50.0%'});
    expect(details.metrics).toContainEqual({label:'Timestamped records / sec',value:'0.40'});
    expect(details.breakdown?.map(r=>r.label)).toEqual(expect.arrayContaining(['MS/TP 0 · MAC 3 → ReadProperty requests → MS/TP 0 · MAC 2','MS/TP 0 · MAC 2 → ReadProperty replies → MS/TP 0 · MAC 1']));
    const unclassified=captureTraffic({...decoded,totalPackets:5},'all','wire',{includeOther:true}),d=captureTrafficData(unclassified);
    const unknown=inspectionTargets(d.nodes.map(n=>({...n,value:n.rows.reduce((sum,i)=>sum+unclassified[i].count,0)})),d.links).find(t=>t.label==='Unattributed records')!;
    expect(captureInspection(unknown,unclassified,d,range).metrics.some(m=>m.label.includes('/ sec'))).toBe(false);
  });
  it('conserves simulated contributor counts and distinguishes queue failure context from successful latency',()=>{
    const input:MstpThroughputInput={baudRate:38400,maxMaster:2,maxInfoFrames:10,confirmed:true,requestBytes:20,responseBytes:60,npduBytes:2,replyDelayMs:2,tokenUseDelayMs:1,usageTimeoutMs:20,durationSeconds:3,queueDepth:2,timeoutMs:300,timeoutScope:'reply',retryCount:1,maxOutstanding:1,
      devices:[0,1,2].map(id=>({id,name:`Device ${id}`,mac:id,role:id?'listener':'poller',targetMac:1,pollsPerSecond:0,maxInfoFrames:null,offline:id===1})),schedulers:[{...createMstpScheduler(1,0),intervalSeconds:.05}]};
    const result=calculateMstpThroughput(input);if(!result.valid)throw Error(result.errors.join(' '));
    const graph=mstpFlowGraph(result.queue,input,'scheduled',true),targets=inspectionTargets(graph.nodes,graph.links);
    for(const link of graph.links)expect(link.contributions.reduce((sum,c)=>sum+c.count,0)).toBe(link.count);
    for(const target of targets){const detail=mstpInspection(target,graph.nodes,graph.links,result.queue,input,'scheduled');expect(detail.metrics[0].value).toBe(target.value.toLocaleString());}
    const failure=targets.find(t=>t.kind==='node'&&t.label==='Expired in flight')!;
    const detail=mstpInspection(failure,graph.nodes,graph.links,result.queue,input,'scheduled');
    expect(detail.notes.join(' ')).toContain('Configured offline destinations');
    expect(detail.notes.join(' ')).toContain('does not interrupt physical traffic');
    expect(detail.metrics.some(m=>m.label==='Successful work latency')).toBe(false);
    const queue=targets.find(t=>t.kind==='node'&&t.label==='Device 0 queue')!;
    expect(mstpInspection(queue,graph.nodes,graph.links,result.queue,input,'scheduled').metrics).toContainEqual({label:'Waiting limit per station',value:'2'});
  });
});
