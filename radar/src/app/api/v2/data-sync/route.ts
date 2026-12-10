import { execFile, spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { checkAccess } from "@/lib/server/access";
import { getStore } from "@/lib/v2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const root = process.cwd();
const configPath = join(root, "data", "sync-ui.json");
const keyPath = process.env.RADAR_AI_KEY_FILE || join(root, "data", ".ai-key");
const statusPath = join(root, "data", "sync-import-status.json");
const logPath = join(root, "data", "sync-operation-log.json");
const run = promisify(execFile);
type Config = { passwordCipher?: string };
const readJson = async (path: string) => { try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; } };
function secretKey() {
  mkdirSync(dirname(keyPath), { recursive: true });
  if (!existsSync(/* turbopackIgnore: true */ keyPath)) writeFileSync(keyPath, randomBytes(32), { flag: "wx" });
  const key = readFileSync(/* turbopackIgnore: true */ keyPath);
  if (key.length !== 32) throw new Error("本机密钥无效");
  return key;
}
function encrypt(value: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}
function decrypt(value: string) {
  const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", secretKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
async function config(): Promise<Config> { return (await readJson(configPath)) || {}; }
function failure(error: unknown) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }); }

export async function GET(request: Request) {
  try {
    checkAccess(request);
    const value = await config();
    const importStatus = await readJson(statusPath);
    if (importStatus?.state === "success" && importStatus.detail === "数据已导入，正在重启服务") {
      importStatus.detail = "数据已导入";
    }
    return Response.json({ hasPassword: Boolean(value.passwordCipher), importStatus }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    checkAccess(request, true);
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      if (form.get("action") !== "import") throw new Error("操作无效");
      const file = form.get("file");
      if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".rds")) throw new Error("请选择 .rds 加密数据文件");
      if (file.size < 53 || file.size > 1_073_741_824) throw new Error("文件大小无效或超过 1GB");
      const password = String(form.get("password") || "");
      if (password.length < 12) throw new Error("请输入导出时使用的密码（至少 12 个字符）");
      if (form.get("confirm") !== "yes") throw new Error("请确认导入会覆盖本机数据");
      const active = getStore().prepare("SELECT count(*) AS n FROM ai_jobs WHERE status IN ('queued','running')").get() as { n: number };
      if (active.n) throw new Error(`还有 ${active.n} 个 AI 任务进行中，完成后再导入`);
      const previousImport = await readJson(statusPath) as { state?: string; at?: string } | null;
      if (previousImport?.at && ["queued", "running"].includes(previousImport.state || "") && Date.now() - Date.parse(previousImport.at) < 10 * 60_000) throw new Error("已有数据导入进行中，请等待完成");
      const uploadDir = join(root, "data", "sync-uploads");
      await mkdir(uploadDir, { recursive: true });
      const runId = randomUUID();
      const path = join(uploadDir, `${runId}.rds`);
      try { await pipeline(Readable.fromWeb(file.stream() as import("node:stream/web").ReadableStream), createWriteStream(path, { flags: "wx" })); }
      catch (error) { await rm(path, { force: true }); throw error; }
      try {
        await writeFile(statusPath, JSON.stringify({ action: "import", runId, state: "queued", detail: "导入已提交，等待服务处理", at: new Date().toISOString() }));
        const child = spawn(process.execPath, [join(root, "scripts", "import-sync-and-restart.mjs")], { cwd: root, env: { ...process.env, RADAR_SYNC_FILE: path, RADAR_SYNC_PASSWORD: password, RADAR_SYNC_RUN_ID: runId }, detached: true, stdio: "ignore", windowsHide: true });
        child.unref();
      } catch (error) { await rm(path, { force: true }); throw error; }
      return Response.json({ ok: true, runId, message: "导入已启动；完成后页面会自动刷新" });
    }
    const body = await request.json() as { action?: string; password?: string };
    const current = await config();
    if (body.action === "reveal") {
      if (!current.passwordCipher) throw new Error("尚未保存导出密码");
      return Response.json({ password: decrypt(current.passwordCipher) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action === "configure") {
      if (!body.password || body.password.length < 12) throw new Error("密码至少需要 12 个字符");
      await mkdir(dirname(configPath), { recursive: true });
      await writeFile(configPath, JSON.stringify({ passwordCipher: encrypt(body.password) }));
      return Response.json({ ok: true });
    }
    if (body.action !== "export") throw new Error("操作无效");
    const password = body.password || (current.passwordCipher ? decrypt(current.passwordCipher) : "");
    if (password.length < 12) throw new Error("请先设置至少 12 个字符的导出密码");
    const exportDir = join(root, "data", "sync-exports");
    await mkdir(exportDir, { recursive: true });
    const path = join(exportDir, `${randomUUID()}.rds`);
    try {
      await run(process.execPath, [join(root, "scripts", "sync-data.mjs"), "export-file"], { cwd: root, env: { ...process.env, RADAR_SYNC_FILE: path, RADAR_SYNC_PASSWORD: password }, windowsHide: true, timeout: 300_000 });
      const size = (await stat(path)).size;
      const previous = (await readJson(logPath)) || [];
      await writeFile(logPath, JSON.stringify([{ action: "export", state: "success", detail: `导出成功 · ${size} 字节`, at: new Date().toISOString() }, ...previous].slice(0, 100)));
      const stream = createReadStream(path);
      stream.on("close", () => { void rm(path, { force: true }); });
      const name = `radar-${new Date().toISOString().slice(0, 10)}.rds`;
      return new Response(Readable.toWeb(stream) as ReadableStream, { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size), "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
    } catch (error) {
      await rm(path, { force: true });
      const previous = (await readJson(logPath)) || [];
      await writeFile(logPath, JSON.stringify([{ action: "export", state: "error", detail: error instanceof Error ? error.message : String(error), at: new Date().toISOString() }, ...previous].slice(0, 100)));
      throw error;
    }
  } catch (error) { return failure(error); }
}
