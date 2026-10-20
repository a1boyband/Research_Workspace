import { timingSafeEqual, createHash } from "node:crypto";

function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function checkAccess(request: Request, write = false) {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const isLoopback = (name: string) =>
    ["127.0.0.1", "localhost", "[::1]"].includes(name.toLowerCase());
  const local = isLoopback(host);
  const origin = request.headers.get("origin");
  if (write && origin) {
    const o = new URL(origin);
    const aliases =
      local &&
      isLoopback(o.hostname) &&
      o.port === url.port &&
      o.protocol === url.protocol;
    if (o.origin !== url.origin && !aliases) throw new Error("跨站写入被拒绝");
  }
  const configured = process.env.RADAR_ADMIN_TOKEN;
  if (configured) {
    const token = request.headers.get("x-radar-token") || "";
    if (!same(token, configured))
      throw new Error("需要有效的 RADAR_ADMIN_TOKEN");
    return;
  }
  if (!local) throw new Error("未配置访问令牌，仅允许本机访问");
}
export function tokenFingerprint() {
  return process.env.RADAR_ADMIN_TOKEN
    ? createHash("sha256")
        .update(process.env.RADAR_ADMIN_TOKEN)
        .digest("hex")
        .slice(0, 8)
    : null;
}
