"use client";

import { useEffect, useSyncExternalStore } from "react";

type ReadableTelegraph = { id: string; title: string; content: string };
type Status = "idle" | "playing" | "paused";
type Snapshot = { status: Status; index: number; total: number; single: boolean; message: string; currentId: string };
const listeners = new Set<() => void>();
let snapshot: Snapshot = { status: "idle", index: 0, total: 0, single: false, message: "", currentId: "" };
const session: { queue: ReadableTelegraph[]; token: number; utterance: SpeechSynthesisUtterance | null; onSelect: ((id: string) => void) | null } = { queue: [], token: 0, utterance: null, onSelect: null };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
const getSnapshot = () => snapshot;
export const pausedTelegraphId = () => snapshot.status === "paused" ? snapshot.currentId : "";
const setSnapshot = (next: Partial<Snapshot>) => { snapshot = { ...snapshot, ...next }; listeners.forEach((listener) => listener()); };
const segments = (item: ReadableTelegraph) => {
  const body = item.content.trim();
  const title = item.title.trim();
  return (title && !body.startsWith(title) ? `${title}。${body}` : body || title).match(/[\s\S]{1,160}/g) || [];
};
function stop(message = "") {
  session.token++;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  session.queue = []; session.utterance = null;
  setSnapshot({ status: "idle", index: 0, total: 0, currentId: "", message });
}
function speak(itemIndex: number, partIndex: number, token: number) {
  if (session.token !== token) return;
  const item = session.queue[itemIndex];
  if (!item) { stop(); return; }
  const parts = segments(item);
  if (partIndex >= parts.length) {
    if (snapshot.single) { stop(); return; }
    speak(itemIndex + 1, 0, token);
    return;
  }
  if (partIndex === 0) {
    setSnapshot({ index: itemIndex, currentId: item.id });
    session.onSelect?.(item.id);
  }
  const utterance = new SpeechSynthesisUtterance(parts[partIndex]);
  session.utterance = utterance;
  utterance.lang = "zh-CN";
  const voice = window.speechSynthesis.getVoices().find((candidate) => candidate.lang.toLowerCase().startsWith("zh"));
  if (voice) utterance.voice = voice;
  utterance.onend = () => { session.utterance = null; speak(itemIndex, partIndex + 1, token); };
  utterance.onerror = (event) => { if (session.token === token) stop(`朗读中断：${event.error || "语音服务不可用"}`); };
  window.speechSynthesis.speak(utterance);
}
function start(items: ReadableTelegraph[], selectedId: string, single: boolean) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    setSnapshot({ message: "当前浏览器不支持文字转语音。" }); return;
  }
  const queue = single ? items.filter((item) => item.id === selectedId) : [...items].reverse();
  if (!queue.length) { setSnapshot({ message: "当前分类没有可朗读的电报。" }); return; }
  window.speechSynthesis.cancel();
  const token = ++session.token;
  session.queue = [...queue]; session.utterance = null;
  setSnapshot({ status: "playing", index: 0, total: queue.length, single, message: "" });
  speak(0, 0, token);
}
function pauseOrResume() {
  if (snapshot.status === "playing") { window.speechSynthesis.pause(); setSnapshot({ status: "paused" }); }
  else if (snapshot.status === "paused") { window.speechSynthesis.resume(); setSnapshot({ status: "playing" }); }
}
function next() {
  if (snapshot.status === "idle") return;
  window.speechSynthesis.cancel();
  const token = ++session.token;
  if (snapshot.index + 1 >= session.queue.length) { stop(); return; }
  setSnapshot({ status: "playing" });
  speak(snapshot.index + 1, 0, token);
}

export function ClsTelegraphReader({ items, selectedId, onSelect }: { items: ReadableTelegraph[]; selectedId: string; onSelect: (id: string) => void }) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  session.onSelect = onSelect;
  useEffect(() => () => {
    session.onSelect = null;
    if (snapshot.status === "playing") pauseOrResume();
  }, []);
  useEffect(() => {
    if (state.status === "paused" && state.currentId && items.some((item) => item.id === state.currentId)) onSelect(state.currentId);
  }, [items, state.status, state.currentId, onSelect]);
  return <div className="cls-reader" aria-label="电报语音朗读">
    <div className="cls-reader-actions">
      <button type="button" onClick={() => start(items, selectedId, false)} disabled={!items.length}>▶ 从最早一条朗读</button>
      <button type="button" onClick={() => start(items, selectedId, true)} disabled={!selectedId}>朗读当前</button>
      <button type="button" onClick={pauseOrResume} disabled={state.status === "idle"}>{state.status === "paused" ? "▶ 继续" : "Ⅱ 暂停"}</button>
      <button type="button" onClick={next} disabled={state.status === "idle" || state.single}>下一条</button>
      <button type="button" onClick={() => stop()} disabled={state.status === "idle"}>停止</button>
    </div>
    <span role="status" aria-live="polite">{state.message || (state.status === "idle" ? "使用浏览器中文语音朗读" : `${state.status === "paused" ? "已暂停，可切换页面后继续" : "正在朗读"} · 第 ${state.index + 1} / ${state.total} 条`)}</span>
  </div>;
}
