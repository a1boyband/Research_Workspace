import { Agent } from "undici";

// Explicit dispatcher keeps application requests direct even when the host
// process has HTTP(S)_PROXY or NODE_USE_ENV_PROXY configured.
let directDispatcher = new Agent();

export async function directFetch(url: string, init: RequestInit = {}) {
  try {
    return await fetch(url, { ...init, dispatcher: directDispatcher } as RequestInit);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
    const method = (init.method || "GET").toUpperCase();
    const connectionFailed = error instanceof TypeError && error.message === "fetch failed";
    if (method !== "GET" || init.signal?.aborted ||
      (!connectionFailed && code !== "EACCES" && code !== "EPERM")) throw error;
    // A network-mode switch can leave long-running GET consumers with stale sockets.
    // Retry once on a new direct connection; never replay a write request.
    const stale = directDispatcher;
    directDispatcher = new Agent();
    void stale.close().catch(() => {});
    return fetch(url, { ...init, dispatcher: directDispatcher } as RequestInit);
  }
}
