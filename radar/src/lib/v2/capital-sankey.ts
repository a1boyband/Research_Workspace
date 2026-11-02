export type SankeyEvent={fund:string;region:string;industry:string;amount:number|null};
export type SankeyNode={key:string;name:string;level:number;x:number;y:number;height:number;value:number};
export type SankeyLink={key:string;from:string;to:string;level:number;value:number;path:string};

export function capitalSankey(events:SankeyEvent[],metric:"events"|"amount") {
  const complete=events.filter(e=>e.fund.trim()&&e.region.trim()&&e.industry.trim()&&(metric==="events"||e.amount!==null&&e.amount>0));
  const value=(e:SankeyEvent)=>metric==="amount"?e.amount||0:1;
  const names=["fund","region","industry"] as const;
  const totals=names.map(key=>{const map=new Map<string,number>();for(const e of complete)map.set(e[key],(map.get(e[key])||0)+value(e));return map;});
  const selected=totals.map(map=>new Set([...map].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"zh-CN")).slice(0,10).map(([name])=>name)));
  const rows=complete.filter(e=>names.every((key,i)=>selected[i].has(e[key])));
  const total=rows.reduce((sum,e)=>sum+value(e),0);
  const height=Math.max(360,Math.max(...selected.map(s=>s.size),1)*48+24);
  const gap=13, top=38, bottom=16;
  const scale=total?Math.min(...names.map((key,i)=>(height-top-bottom-gap*(new Set(rows.map(e=>e[key])).size-1))/total)):0;
  const nodes:SankeyNode[]=[];
  const byKey=new Map<string,SankeyNode>();
  names.forEach((key,level)=>{let y=top;const aggregate=new Map<string,number>();for(const e of rows)aggregate.set(e[key],(aggregate.get(e[key])||0)+value(e));for(const [name,amount] of [...aggregate].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"zh-CN"))){const node={key:`${level}:${name}`,name,level,x:20+level*340,y,height:amount*scale,value:amount};nodes.push(node);byKey.set(node.key,node);y+=node.height+gap;}});
  const links:SankeyLink[]=[];
  const outgoing=new Map<string,number>(),incoming=new Map<string,number>();
  for(let level=0;level<2;level++){const grouped=new Map<string,{from:string;to:string;value:number}>();for(const e of rows){const from=e[names[level]],to=e[names[level+1]];const key=`${from}\u0000${to}`;const previous=grouped.get(key);grouped.set(key,{from,to,value:(previous?.value||0)+value(e)});}for(const [key,item] of [...grouped].sort((a,b)=>a[1].from.localeCompare(b[1].from,"zh-CN")||a[1].to.localeCompare(b[1].to,"zh-CN"))){const left=byKey.get(`${level}:${item.from}`)!,right=byKey.get(`${level+1}:${item.to}`)!;const thickness=item.value*scale;const sy=left.y+(outgoing.get(left.key)||0),ty=right.y+(incoming.get(right.key)||0);outgoing.set(left.key,(outgoing.get(left.key)||0)+thickness);incoming.set(right.key,(incoming.get(right.key)||0)+thickness);const x1=left.x+170,x2=right.x,mid=(x1+x2)/2;const path=`M${x1},${sy} C${mid},${sy} ${mid},${ty} ${x2},${ty} L${x2},${ty+thickness} C${mid},${ty+thickness} ${mid},${sy+thickness} ${x1},${sy+thickness} Z`;links.push({key:`${level}:${key}`,from:item.from,to:item.to,level,value:item.value,path});}}
  return {nodes,links,height,displayed:rows.length,excluded:events.length-rows.length};
}
