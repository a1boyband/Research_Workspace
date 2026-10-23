import { timingSafeEqual, createHash } from "node:crypto";

function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function isLanHost(host: string) {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [first, second] = parts.map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}
export function checkAccess(request: Request, write = false) {
  const url = new URL(request.url);
  const requestedHost = request.headers.get("host");
  const target = url.hostname === "0.0.0.0" && requestedHost ? new URL(`${url.protocol}//${requestedHost}`) : url;
  const host = target.hostname.toLowerCase();
  const isLoopback = (name: string) =>
    ["127.0.0.1", "localhost", "[::1]"].includes(name.toLowerCase());
  const local = isLoopback(host);
  const origin = request.headers.get("origin");
  if (write && origin) {
    const o = new URL(origin);
    const aliases =
      local &&
      isLoopback(o.hostname) &&
      o.port === target.port &&
      o.protocol === target.protocol;
    if (o.origin !== target.origin && !aliases) throw new Error("跨站写入被拒绝");
  }
  const configured = process.env.RADAR_ADMIN_TOKEN;
  if (configured) {
    const token = request.headers.get("x-radar-token") || "";
    if (!same(token, configured))
      throw new Error("需要有效的 RADAR_ADMIN_TOKEN");
    return;
  }
  if (!local && !isLanHost(host)) throw new Error("仅允许本机或局域网访问");
}
export function tokenFingerprint() {
  return process.env.RADAR_ADMIN_TOKEN
    ? createHash("sha256")
        .update(process.env.RADAR_ADMIN_TOKEN)
        .digest("hex")
        .slice(0, 8)
    : null;
}
