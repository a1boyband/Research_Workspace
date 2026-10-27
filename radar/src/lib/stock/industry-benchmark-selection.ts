import type { LinkedIndustryIndex } from "../v2/industry-indices";

export type BenchmarkSelection = {mode:"single"|"average";indices:LinkedIndustryIndex[];reason:string};
const normalize=(value:string)=>value.normalize("NFKC").toLowerCase().replace(/概念|指数|板块|行业|\s|[·/／\-]/g,"");

/** Prefer a unique product-level name match. Ambiguous or generic matches use an equal-return basket. */
export function chooseIndustryBenchmarks(indices:LinkedIndustryIndex[],product:string):BenchmarkSelection|null {
  if(!indices.length)return null;
  if(indices.length===1)return {mode:"single",indices,reason:"当前产业仅关联一个指数"};
  const target=normalize(product);
  const scored=indices.map(index=>{
    const name=normalize(index.name);
    if(!name||!target)return {index,score:0};
    if(target.includes(name))return {index,score:name.length*10};
    const grams=[...new Set(Array.from({length:Math.max(0,name.length-1)},(_,i)=>name.slice(i,i+2)))];
    const common=grams.filter(gram=>target.includes(gram)&&!["机器","器人","智能"].includes(gram)).length;
    return {index,score:common*2};
  });
  const highest=Math.max(...scored.map(item=>item.score));
  const winners=scored.filter(item=>item.score===highest);
  if(highest>0&&winners.length===1)return {mode:"single",indices:[winners[0].index],reason:`「${winners[0].index.name}」与产品方向的名称最接近`};
  return {mode:"average",indices,reason:"产品方向无法区分唯一最接近的指数，使用已关联指数的同窗口收益率等权平均"};
}
