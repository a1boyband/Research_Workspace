"use client";
import { Children, cloneElement, isValidElement, type ReactElement, type ButtonHTMLAttributes, type ReactNode } from "react";

export function AccessibleTabBar({children,className,label,panelId}:{children:ReactNode;className:string;label:string;panelId:string}) {
  return <div className={className} role="tablist" aria-label={label} onKeyDown={event=>{
    const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'));
    const current=tabs.indexOf(event.target as HTMLButtonElement);
    if(current<0 || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
    event.preventDefault();
    const next=event.key==="Home"?0:event.key==="End"?tabs.length-1:(current+(event.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;
    tabs[next]?.focus();tabs[next]?.click();
  }}>{Children.map(children,child=>{
    if(!isValidElement(child))return child;
    const button=child as ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>;
    const active=button.props.className?.split(" ").includes("active")||button.props["aria-selected"]===true;
    return cloneElement(button,{role:"tab","aria-selected":!!active,"aria-current":undefined,"aria-controls":panelId,tabIndex:active?0:-1});
  })}</div>;
}
