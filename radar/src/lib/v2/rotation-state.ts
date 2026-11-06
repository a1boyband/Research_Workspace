import type { HeatPeriod } from "./market-treemap";
export type RotationState="反转回流"|"资金退潮"|"加速流入"|"持续流入"|"震荡/弱势";
export type RotationResult={state:RotationState|null;detail:string;quality:"valid"|"insufficient";reason:string;strengths:number[]};
export type FlowPeriod={key:string;netFlow:number;turnover:number;days:number;complete:boolean};
export function continuousPeriods(periods:FlowPeriod[],frequency:HeatPeriod){
  if(periods.length<6)return false;
  if(frequency==="day")return true;
  const list=periods.slice(-6);
  for(let i=1;i<list.length;i++){
    const previous=list[i-1].key,current=list[i].key;
    if(frequency==="quarter"){
      const [y,q]=previous.split(" Q").map(Number),[cy,cq]=current.split(" Q").map(Number);
      if(cy*4+cq!==y*4+q+1)return false;
    }else if(frequency==="year"){
      if(Number(current)!==Number(previous)+1)return false;
    }else{
      const d=new Date(previous+"-01T00:00:00Z");
      if(frequency==="week"){const w=new Date(previous+"T00:00:00Z");w.setUTCDate(w.getUTCDate()+7);if(w.toISOString().slice(0,10)!==current)return false;}
      else{d.setUTCMonth(d.getUTCMonth()+1);if(d.toISOString().slice(0,7)!==current)return false;}
    }
  }
  return true;
}
export const ROTATION_PARAMETERS:Record<HeatPeriod,{epsilon:number;delta:number;acceleration:number}>={
  day:{epsilon:.12,delta:.2,acceleration:1.3},week:{epsilon:.1,delta:.18,acceleration:1.3},
  month:{epsilon:.08,delta:.15,acceleration:1.3},quarter:{epsilon:.07,delta:.12,acceleration:1.3},
  year:{epsilon:.06,delta:.1,acceleration:1.3},
};
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
export function classifyRotation(periods:FlowPeriod[],frequency:HeatPeriod):RotationResult{
  const fail=(reason:string):RotationResult=>({state:null,detail:"不可判定",quality:"insufficient",reason,strengths:[]});
  const six=periods.slice(-6);
  if(six.length<6)return fail("不足六个已结束周期");
  if(!continuousPeriods(six,frequency))return fail("周期不连续");
  if(six.some(p=>!p.complete||p.days<1||!Number.isFinite(p.netFlow)||!Number.isFinite(p.turnover)||p.turnover<=0))return fail("周期资金或成交额缺失");
  const s=six.map(p=>p.netFlow/p.turnover*100),b=s.slice(0,3),a=s.slice(3),cfg=ROTATION_PARAMETERS[frequency],delta=mean(a)-mean(b),eps=cfg.epsilon;
  const result=(state:RotationState,detail:string):RotationResult=>({state,detail,quality:"valid",reason:"",strengths:s});
  if(mean(b)<-eps&&a[2]>eps&&delta>=cfg.delta&&(a[2]>=a[1]||a[1]>eps))return result("反转回流",a[1]>eps?"回流确认":"初步回流");
  if(b.every(v=>v>eps)&&delta<=-cfg.delta&&(a[2]<-eps||a[2]<=eps&&a[1]<a[0]-cfg.delta&&a[2]<a[1]-cfg.delta))return result("资金退潮",a[2]<-eps?"退潮确认":"初步退潮");
  if(mean(b)>eps&&a.every(v=>v>eps)&&mean(a)>=mean(b)*cfg.acceleration&&delta>=cfg.delta&&a[2]>=a[1]-cfg.delta)return result("加速流入",a[2]<a[1]?"边际减速":"加速确认");
  if(a.every(v=>v>eps))return result("持续流入",a[2]>a[0]+cfg.delta?"增强":a[2]<a[0]-cfg.delta?"减弱":"稳定");
  if(a.every(v=>v<-eps))return result("震荡/弱势",a[2]>a[0]+cfg.delta?"流出压力缓解":"持续流出");
  const flips=a.slice(1).filter((v,i)=>Math.sign(v)!==Math.sign(a[i])).length;
  return result("震荡/弱势",flips>=2?"震荡":"方向不明");
}
