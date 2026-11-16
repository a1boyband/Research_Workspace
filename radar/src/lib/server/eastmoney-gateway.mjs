import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

// AKShare 1.20.65 performs per-request retries and fails fast on push2 resets.
// Keep one local slot across Next.js and collectors so simultaneous jobs do not
// turn its per-request retry policy into a burst from this machine.
const gateDir = process.env.RADAR_EASTMONEY_GATE_DIR || join(process.cwd(), "data", "eastmoney-gateway");
const lockPath = join(gateDir, "request.lock");
const statePath = join(gateDir, "state.json");
const interval = Math.max(0, Number(process.env.RADAR_EASTMONEY_INTERVAL_MS ?? 4000));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const retryStatuses = new Set([429, 500, 502, 503, 504]);

export class Push2RateLimitError extends Error {
  constructor(cause) {
    super("东方财富 push2 行情连接被重置，疑似临时限流；本次停止重试", { cause });
    this.name = "Push2RateLimitError";
  }
}

// AKShare 1.20.65 checks the wrapped RemoteDisconnected/ConnectionResetError.
// Undici reports the same condition with ECONNRESET or UND_ERR_SOCKET.
export function isPush2Disconnect(error) {
  const seen = new Set();
  const stack = [error];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const code = String(value.code || "");
    const name = String(value.name || "");
    const message = String(value.message || "");
    if (code === "ECONNRESET" || name === "RemoteDisconnected" ||
      (code === "UND_ERR_SOCKET" && /other side closed|socket hang up|closed connection/i.test(message))) return true;
    if (value.cause) stack.push(value.cause);
    if (Array.isArray(value.errors)) stack.push(...value.errors);
  }
  return false;
}

function isRetryableNetworkError(error) {
  const seen = new Set();
  const stack = [error];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const code = String(value.code || "");
    if (["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EACCES", "EPERM",
      "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
      "UND_ERR_SOCKET", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"].includes(code)) return true;
    if ((value.name === "TypeError" && value.message === "fetch failed") || value.name === "TimeoutError") return true;
    if (value.cause) stack.push(value.cause);
    if (Array.isArray(value.errors)) stack.push(...value.errors);
  }
  return false;
}

async function lock(signal) {
  await mkdir(gateDir, { recursive: true });
  while (true) {
    if (signal?.aborted) throw signal.reason;
    try { return await open(lockPath, "wx"); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try { if (Date.now() - (await stat(lockPath)).mtimeMs > 120000) await rm(lockPath, { force: true }); }
      catch (cause) { if (cause.code !== "ENOENT") throw cause; }
      await pause(100);
    }
  }
}

async function lastRequestAt() {
  try { return Number(JSON.parse(await readFile(statePath, "utf8")).lastAt) || 0; }
  catch (error) { if (error.code === "ENOENT") return 0; throw error; }
}

export async function withEastmoneyBudget(task, signal) {
  const handle = await lock(signal);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = Math.max(0, (await lastRequestAt()) + interval - Date.now());
      if (wait) await pause(wait);
      if (signal?.aborted) throw signal.reason;
      await writeFile(statePath, JSON.stringify({ lastAt: Date.now() }));
      try {
        const result = await task();
        if (!retryStatuses.has(result.status) || attempt === 2) return result;
        await result.body?.cancel?.();
      } catch (error) {
        if (error instanceof Push2RateLimitError) throw error;
        if (isPush2Disconnect(error)) throw new Push2RateLimitError(error);
        if (signal?.aborted || !isRetryableNetworkError(error) || attempt === 2) throw error;
      }
      // Exactly the retry backoff from AKShare 1.20.65: 1-2s, then 2-3s.
      await pause(2 ** attempt * 1000 + Math.random() * 1000);
    }
  } finally { await handle.close(); await rm(lockPath, { force: true }); }
}
