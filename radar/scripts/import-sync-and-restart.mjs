import { execFile } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const statusPath = join(root, "data", "sync-import-status.json");
const logPath = join(root, "data", "sync-operation-log.json");
const script = (name) => join(root, "scripts", name);
const status = async (state, detail) => {
  const entry = { action: "import", runId: process.env.RADAR_SYNC_RUN_ID || "", state, detail, at: new Date().toISOString() };
  await writeFile(statusPath, JSON.stringify(entry));
  let previous = [];
  try { previous = JSON.parse(await readFile(logPath, "utf8")); } catch { /* First run. */ }
  await writeFile(logPath, JSON.stringify([entry, ...previous].slice(0, 100)));
};
await new Promise((done) => setTimeout(done, 1500));
let importError = "";
try {
  await status("running", "正在停止服务并导入数据");
  await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script("stop-radar.ps1")], { cwd: root, windowsHide: true });
  const result = await run(process.execPath, [script("sync-data.mjs"), "import-file"], { cwd: root, windowsHide: true, env: process.env });
  await status("running", result.stdout.trim() || "数据包已通过校验");
  const configPath = join(root, "data", "sync-ui.json");
  try {
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const key = await readFile(process.env.RADAR_AI_KEY_FILE || join(root, "data", ".ai-key"));
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(process.env.RADAR_SYNC_PASSWORD || "", "utf8"), cipher.final()]);
    config.passwordCipher = [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
    await writeFile(configPath, JSON.stringify(config));
  } catch { /* Import itself succeeded; password can be entered again. */ }
  await status("running", "数据已导入，正在重启服务");
} catch (error) {
  const detail = [error?.stderr, error?.stdout, error?.message].filter(Boolean).join("\n");
  importError = detail.slice(0, 3000) || "导入失败";
}

try {
  await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script("start-radar.ps1"), "-NoBrowser"], { cwd: root, windowsHide: true });
} catch (error) {
  const detail = error instanceof Error ? error.message.slice(0, 300) : "未知错误";
  importError = importError
    ? `${importError}\n服务重启失败：${detail}`
    : `数据已导入，但服务重启失败：${detail}`;
} finally {
  if (process.env.RADAR_SYNC_FILE) {
    await rm(process.env.RADAR_SYNC_FILE, { force: true }).catch(error => {
      console.error("清理导入文件失败", error);
    });
  }
}
await status(importError ? "error" : "success", importError || "数据已导入，服务已重启");
