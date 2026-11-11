"use client";
import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, ColorType, HistogramSeries, LineSeries, createChart, type IChartApi, type Time } from "lightweight-charts";
import type { IndexBar } from "@/lib/v2/market-index";
import type { MarketNote } from "@/lib/v2/market-journal";

const chartDate=(value:Time)=>{
  if(typeof value==="string")return value.slice(0,10).replaceAll("-","/");
  if(typeof value==="number")return new Date(value*1000).toISOString().slice(0,10).replaceAll("-","/");
  return `${value.year}/${String(value.month).padStart(2,"0")}/${String(value.day).padStart(2,"0")}`;
};
const dateAt=(value:Time)=>chartDate(value).replaceAll("/","-");
type NoteCard={date:string;left:number;top:number;x:number;y:number;lineEnd:number;lineEndX:number;title:string;content:string;count:number};
const noteCardHeight=70;

export function MarketJournalChart({bars,notes,showNotes,mode,showIndex,ma,selected,focusLatest,compact=false,onSelect,onCreate}:{bars:IndexBar[];notes:MarketNote[];showNotes:boolean;mode:"line"|"candle";showIndex:boolean;ma:number[];selected:string;focusLatest:number;compact?:boolean;onSelect:(date:string,point:{x:number;y:number})=>void;onCreate:(date:string)=>void}){
  const host=useRef<HTMLDivElement>(null);
  const chart=useRef<IChartApi|null>(null);
  const onSelectRef=useRef(onSelect);
  const onCreateRef=useRef(onCreate);
  const priceToY=useRef<((price:number)=>number|null)|null>(null);
  const [hoverDate,setHoverDate]=useState<string|null>(null);
  const [cards,setCards]=useState<NoteCard[]>([]);
  onSelectRef.current=onSelect;
  onCreateRef.current=onCreate;
  useEffect(()=>{
    if(!host.current)return;
    const chartHeight=()=>{const pageTop=host.current!.getBoundingClientRect().top+window.scrollY;return compact?Math.max(320,Math.min(980,window.innerHeight-pageTop-58)):Math.min(760,Math.max(280,window.innerHeight-pageTop-48));};
    const instance=createChart(host.current,{height:chartHeight(),width:host.current.clientWidth,
      layout:{background:{type:ColorType.Solid,color:"#fff"},textColor:"#687481"},
      grid:{vertLines:{color:"#edf1f4"},horzLines:{color:"#edf1f4"}},
      leftPriceScale:{visible:true,borderColor:"#dce4e9"},rightPriceScale:{visible:false},
      crosshair:{vertLine:{color:"#a9b9c5",labelBackgroundColor:"#17664f"},horzLine:{color:"#a9b9c5",labelBackgroundColor:"#17664f"}},
      handleScroll:true,handleScale:true,
      localization:{locale:"zh-CN",dateFormat:"yyyy/MM/dd"},
      timeScale:{borderColor:"#dce4e9",timeVisible:false,rightOffset:8,barSpacing:9,tickMarkFormatter:(time:Time)=>chartDate(time)}});
    chart.current=instance;
    const handleCrosshair=(param:{time?:Time})=>setHoverDate(param.time?dateAt(param.time):null);
    instance.subscribeCrosshairMove(handleCrosshair);
    host.current.querySelectorAll(".tv-lightweight-charts table tr:last-child td:nth-child(2) canvas").forEach(canvas=>{
      canvas.setAttribute("title","点击日期，记录或查看当天手记");
    });
    const handleClick=(event:MouseEvent)=>{
      if((event.target as Element).closest("a"))return;
      const rect=host.current!.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
      const plotX=x-instance.priceScale("left").width();
      if(y>=rect.height-38){const value=instance.timeScale().coordinateToTime(plotX);if(value){event.stopPropagation();onSelectRef.current(dateAt(value),{x,y});return;}}
    };
    const handleDblClick=(event:MouseEvent)=>{
      if((event.target as Element).closest("a"))return;
      const rect=host.current!.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
      const plotX=x-instance.priceScale("left").width();
      if(plotX<0||plotX>rect.width-instance.priceScale("left").width())return;
      const value=instance.timeScale().coordinateToTime(plotX);
      if(!value)return;
      event.preventDefault();event.stopPropagation();
      onCreateRef.current(dateAt(value));
    };
    host.current.addEventListener("click",handleClick,true);
    host.current.addEventListener("dblclick",handleDblClick,true);
    const resize=()=>instance.applyOptions({width:host.current?.clientWidth||600,height:chartHeight()});
    const observer=new ResizeObserver(resize);observer.observe(host.current);
    window.addEventListener("resize",resize);
    return()=>{host.current?.removeEventListener("click",handleClick,true);host.current?.removeEventListener("dblclick",handleDblClick,true);observer.disconnect();window.removeEventListener("resize",resize);instance.unsubscribeCrosshairMove(handleCrosshair);chart.current=null;instance.remove();};
  },[]);
  useEffect(()=>{
    const instance=chart.current;if(!instance)return;
    const complete=bars.filter((b):b is IndexBar&{open:number;high:number;low:number}=>b.open!==null&&b.high!==null&&b.low!==null);
    const candle=instance.addSeries(CandlestickSeries,{priceScaleId:"left",upColor:"#d94f4f",downColor:"#18a06c",borderUpColor:"#d94f4f",borderDownColor:"#18a06c",wickUpColor:"#d94f4f",wickDownColor:"#18a06c",visible:showIndex&&mode==="candle"});
    const line=instance.addSeries(LineSeries,{priceScaleId:"left",color:"#3265f5",lineWidth:2,visible:showIndex&&mode==="line"});
    candle.setData(complete.map(b=>({time:b.date,open:b.open,high:b.high,low:b.low,close:b.close})));
    line.setData(bars.map(b=>({time:b.date,value:b.close})));
    priceToY.current=(price:number)=>(mode==="candle"&&complete.length?candle:line).priceToCoordinate(price);
    const volume=bars.some(b=>b.volume!==null)?instance.addSeries(HistogramSeries,{priceScaleId:"right",priceFormat:{type:"volume"},priceLineVisible:false,lastValueVisible:false,title:"成交量（手）",visible:showIndex},1):null;
    volume?.setData(bars.flatMap((bar,i)=>bar.volume===null?[]:[{time:bar.date,value:bar.volume,color:(bar.open!==null?bar.close>=bar.open:i===0||bar.close>=bars[i-1].close)?"#d94f4f":"#18a06c"}]));
    if(volume){instance.panes()[0]?.setStretchFactor(4);instance.panes()[1]?.setStretchFactor(1);}
    const colors:Record<number,string>={5:"#f0a02f",10:"#3479e3",20:"#d64ac7",30:"#e65f39",60:"#25b779"};
    const averages=ma.map(period=>{const series=instance.addSeries(LineSeries,{priceScaleId:"left",color:colors[period],lineWidth:1,priceLineVisible:false,lastValueVisible:true,title:`MA${period}`,crosshairMarkerVisible:false,visible:showIndex});
      series.setData(bars.flatMap((bar,i)=>{if(i+1<period)return [];const slice=bars.slice(i+1-period,i+1);return [{time:bar.date,value:slice.reduce((sum,item)=>sum+item.close,0)/period}];}));return series;});
    return()=>{if(chart.current!==instance)return;priceToY.current=null;for(const series of averages)instance.removeSeries(series);if(volume)instance.removeSeries(volume);instance.removeSeries(candle);instance.removeSeries(line);};
  },[bars,notes,showNotes,mode,showIndex,ma]);
  useEffect(()=>{const adjust=()=>{const instance=chart.current;if(!instance)return;const height=instance.panes()[0]?.getHeight()||220;const margin=showNotes?Math.min(0.42,Math.max(0.2,(noteCardHeight+9)/height)):0.08;instance.priceScale("left").applyOptions({scaleMargins:{top:margin,bottom:showNotes?margin:0.12}});};adjust();window.addEventListener("resize",adjust);return()=>window.removeEventListener("resize",adjust);},[showNotes,bars]);
  useEffect(()=>{
    const instance=chart.current;if(!instance||!showNotes||!bars.length||!notes.length){setCards([]);return;}
    let frame=0;
    const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      const width=host.current?.clientWidth||0,leftScale=instance.priceScale("left").width(),paneHeight=instance.panes()[0]?.getHeight()||0;
      const groups=new Map<string,MarketNote[]>();for(const note of notes)groups.set(note.date,[...(groups.get(note.date)||[]),note]);
      const positioned=[...groups].flatMap(([date,items])=>{const bar=[...bars].reverse().find(item=>item.date<=date)||bars[0];const coordinate=instance.timeScale().timeToCoordinate(bar.date);if(coordinate===null)return [];const x=leftScale+coordinate;if(x<leftScale||x>width)return [];return [{date,x,items,bar}];}).sort((a,b)=>a.x-b.x);
      const result:NoteCard[]=[];const occupied:[{left:number;right:number}[],{left:number;right:number}[]]=[[],[]];
      for(const item of positioned){
        const preferred=Math.max(8,Math.min(width-164,item.x-78));
        const y=priceToY.current?.(item.bar.close)??paneHeight/2;
        const preferredLane=y>=paneHeight/2?0:1;
        let placement:{left:number;lane:0|1;distance:number}|null=null;
        for(const lane of [preferredLane,1-preferredLane] as (0|1)[]){
          const maxLeft=Math.max(8,width-164);
          for(let offset=0;offset<=maxLeft+156;offset+=12){
            const candidates=offset===0?[preferred]:[preferred-offset,preferred+offset];
            for(const raw of candidates){const left=Math.max(8,Math.min(maxLeft,raw));if(occupied[lane].some(box=>left<box.right+6&&left+156>box.left-6))continue;const distance=Math.abs(left-preferred);if(!placement||distance<placement.distance)placement={left,lane,distance};}
            if(placement?.distance===0)break;
          }
        }
        const chosen=placement as {left:number;lane:0|1;distance:number}|null;
        if(!chosen)continue;
        occupied[chosen.lane].push({left:chosen.left,right:chosen.left+156});
        const first=item.items[0],above=chosen.lane===0;
        const top=above?8:Math.max(8,paneHeight-noteCardHeight-8);
        result.push({date:item.date,left:chosen.left,top,x:item.x,y,lineEnd:above?top+noteCardHeight:top,lineEndX:chosen.left+78,title:first.title||first.kind,content:first.content,count:item.items.length});
      }
      setCards(result);
    });};
    instance.timeScale().subscribeVisibleLogicalRangeChange(update);window.addEventListener("resize",update);update();
    return()=>{cancelAnimationFrame(frame);instance.timeScale().unsubscribeVisibleLogicalRangeChange(update);window.removeEventListener("resize",update);};
  },[bars,notes,showNotes,mode,ma,compact]);
  useEffect(()=>{if(!chart.current||!bars.length)return;const idx=bars.findIndex(b=>b.date>=selected);const center=idx<0?bars.length-1:idx;chart.current.timeScale().setVisibleLogicalRange({from:Math.max(0,center-60),to:center+60});},[selected,bars]);
  useEffect(()=>{if(!focusLatest||!chart.current||!bars.length)return;chart.current.timeScale().setVisibleLogicalRange({from:Math.max(0,bars.length-110),to:bars.length+8});},[focusLatest,bars]);
  const volumeBar=bars.find(bar=>bar.date===hoverDate&&bar.volume!==null)||bars.findLast(bar=>bar.volume!==null);
  const hoverIndex=bars.findIndex(bar=>bar.date===hoverDate);
  const hoverChange=hoverIndex>0&&bars[hoverIndex-1].close>0?(bars[hoverIndex].close/bars[hoverIndex-1].close-1)*100:null;
  return <div className="journal-chart-frame"><div className="journal-chart-host" ref={host} aria-label="指数日K及成交量图，双击图表日期所在的竖线可记录或查看手记"/>{showNotes&&<svg className="journal-chart-connectors" aria-hidden="true">{cards.map(card=><line key={card.date} x1={card.x} y1={card.y} x2={card.lineEndX} y2={card.lineEnd}/>)}</svg>}{showNotes&&cards.map(card=><button type="button" key={card.date} className="journal-chart-note" style={{left:card.left,top:card.top}} title={`${card.date} ${card.title}`} aria-label={`${card.date} ${card.title}`} onClick={()=>onSelect(card.date,{x:card.left,y:card.top})}><small>{card.date.slice(5)}{card.count>1?` · ${card.count}条`:""}</small><strong>{card.title}</strong><span>{card.content}</span></button>)}{hoverChange!==null&&<div className="journal-change-label" role="status">{hoverDate} 涨跌幅 {hoverChange>=0?"+":""}{hoverChange.toFixed(2)}%</div>}{volumeBar&&<div className="journal-volume-label">成交量 {volumeBar.date} · {(volumeBar.volume!/10000).toLocaleString("zh-CN",{maximumFractionDigits:2})} 万手</div>}</div>;
}
