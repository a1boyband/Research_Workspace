/** Bounded cache with per-key request coalescing and refresh timestamps. */
export class HeatCache<T> {
  private values = new Map<string, { at:number; value:T }>();
  private pending = new Map<string, { at:number; task:Promise<T> }>();
  constructor(private ttl:number|((value:T)=>number)=900_000, private capacity=600) {}
  async get(key:string, refresh:number, load:()=>Promise<T>):Promise<T> {
    const saved=this.values.get(key);
    if(saved && saved.at>=refresh && Date.now()-saved.at<(typeof this.ttl==="function"?this.ttl(saved.value):this.ttl)) return saved.value;
    const running=this.pending.get(key);
    if(running) {
      if(running.at>=refresh) return running.task;
      await running.task.catch(()=>{});
      return this.get(key,refresh,load);
    }
    const at=Date.now();
    const task=Promise.resolve().then(load).then(value=>{
      this.values.delete(key);
      this.values.set(key,{at,value});
      while(this.values.size>this.capacity)this.values.delete(this.values.keys().next().value!);
      return value;
    }).finally(()=>{if(this.pending.get(key)?.task===task)this.pending.delete(key);});
    this.pending.set(key,{at,task});
    return task;
  }
}
export class HeatQueue {
  private active=0;
  private waiting:(()=>void)[]=[];
  constructor(private limit=8){}
  async run<T>(load:()=>Promise<T>):Promise<T>{
    await new Promise<void>(resolve=>{
      const start=()=>{this.active++;resolve();};
      if(this.active<this.limit)start();else this.waiting.push(start);
    });
    try{return await load();}finally{this.active--;this.waiting.shift()?.();}
  }
}
export function heatRefresh(value:string|null):number {
  const n=Number(value);
  return Number.isFinite(n)&&n>1e12&&n<=Date.now()?n:0;
}
