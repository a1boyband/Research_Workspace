import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { AccessibleTabBar } from "../src/app/accessible-tab-bar";

test("tabs expose selection and panel ownership and wrap keyboard focus",()=>{
  const bar=AccessibleTabBar({className:"tabs",label:"详情",panelId:"details",children:[
    React.createElement("button",{key:"a",className:"active"},"总览"),
    React.createElement("button",{key:"b"},"详情")
  ]});
  const children=React.Children.toArray(bar.props.children) as React.ReactElement<Record<string,unknown>>[];
  assert.equal(children[0].props["aria-selected"],true);
  assert.equal(children[1].props.tabIndex,-1);
  assert.equal(children[0].props["aria-controls"],"details");
  const events:string[]=[];
  const tabs=[0,1].map(i=>({focus:()=>events.push(`focus${i}`),click:()=>events.push(`click${i}`)}));
  bar.props.onKeyDown({key:"ArrowLeft",target:tabs[0],currentTarget:{querySelectorAll:()=>tabs},preventDefault:()=>events.push("prevent")} as any);
  assert.deepEqual(events,["prevent","focus1","click1"]);
});
