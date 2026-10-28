"use client";
import { useCallback, useEffect, useState } from "react";
export function useUrlTab<T extends string>(key:string,initial:T,values:readonly T[]) {
  const [value,setValue]=useState<T>(initial);
  const allowed=values.join("|");
  useEffect(()=>{
    const restore=()=>{const next=new URL(window.location.href).searchParams.get(key);setValue(next&&allowed.split("|").includes(next)?next as T:initial);};
    restore();window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[key,initial,allowed]);
  const update=useCallback((next:T)=>{const url=new URL(window.location.href);url.searchParams.set(key,next);if(url.href!==window.location.href)window.history.pushState(null,"",url);setValue(next);},[key]);
  return [value,update] as const;
}
