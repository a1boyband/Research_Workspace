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
    if (code !== "EACCES" && code !== "EPERM") throw error;
    // A network-mode switch can leave the running process with stale sockets.
    // Retry once with a new direct connection, without changing proxy policy.
    const stale = directDispatcher;
    directDispatcher = new Agent();
    void stale.close().catch(() => {});
    return fetch(url, { ...init, dispatcher: directDispatcher } as RequestInit);
  }
}
