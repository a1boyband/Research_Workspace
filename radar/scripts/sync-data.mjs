#!/usr/bin/env node
// Transfer a consistent, encrypted SQLite snapshot between computers.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
} from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  open,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip, createGunzip } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
for (const name of [".env", ".env.local"]) {
  const file = join(root, name);
  if (existsSync(file)) process.loadEnvFile(file);
}
const action = process.argv[2];
const transferFile = process.env.RADAR_SYNC_FILE || "";
const dbPath = resolve(process.env.RADAR_V2_DB_PATH || join(root, "data", "radar-v2.db"));
const keyPath = resolve(process.env.RADAR_AI_KEY_FILE || join(root, "data", ".ai-key"));
const password = process.env.RADAR_SYNC_PASSWORD || "";
const backupDir = resolve(
  process.env.RADAR_SYNC_BACKUP_DIR || join(root, "backups"),
);
const serverStatePath = resolve(
  process.env.RADAR_SYNC_SERVER_STATE_PATH ||
    join(root, "data", "standalone-server.json"),
);
const magic = Buffer.from("RDRSYNC1");

function fail(message) {
  throw new Error(message);
}
async function json(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function managedServerRunning() {
  const state = await json(serverStatePath);
  if (!state?.pid) return false;
  try {
    process.kill(Number(state.pid), 0);
    return true;
  } catch {
    return false;
  }
}
async function encrypt(dbSnapshot, archive) {
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    scryptSync(password, salt, 32),
    iv,
  );
  const dbSize = (await stat(dbSnapshot)).size;
  const key = existsSync(keyPath) ? await readFile(keyPath) : Buffer.alloc(0);
  if (key.length !== 0 && key.length !== 32) fail("本机 AI 密钥文件格式无效。");
  const prefix = Buffer.alloc(9);
  prefix.writeBigUInt64LE(BigInt(dbSize), 0);
  prefix[8] = key.length;
  async function* content() {
    yield prefix;
    yield* createReadStream(dbSnapshot);
    yield key;
  }
  await writeFile(archive, Buffer.concat([magic, salt, iv]), { flag: "wx" });
  await pipeline(
    Readable.from(content()),
    createGzip(),
    cipher,
    createWriteStream(archive, { flags: "a" }),
  );
  await writeFile(archive, cipher.getAuthTag(), { flag: "a" });
}
async function decrypt(archive, bundle) {
  const size = (await stat(archive)).size;
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(archive)) digest.update(chunk);
  console.log(`导入文件：${size} 字节；SHA256 ${digest.digest("hex")}`);
  if (size < 53) fail("同步包不完整。");
  const file = await open(archive, "r");
  const header = Buffer.alloc(36),
    tag = Buffer.alloc(16);
  try {
    await file.read(header, 0, 36, 0);
    await file.read(tag, 0, 16, size - 16);
  } finally {
    await file.close();
  }
  if (!header.subarray(0, 8).equals(magic)) fail("同步包格式不受支持。");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    scryptSync(password, header.subarray(8, 24), 32),
    header.subarray(24, 36),
  );
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(archive, { start: 36, end: size - 17 }),
      decipher,
      createGunzip(),
      createWriteStream(bundle, { flags: "wx" }),
    );
  } catch (error) {
    fail(`解密或解压失败：${error?.code || error?.name || "UnknownError"} · ${error?.message || "未知原因"}。请核对文件 SHA256 与导出密码。`);
  }
}
async function unpack(bundle, outputDb, outputKey) {
  const file = await open(bundle, "r");
  const prefix = Buffer.alloc(9);
  try {
    await file.read(prefix, 0, 9, 0);
  } finally {
    await file.close();
  }
  const dbSize = Number(prefix.readBigUInt64LE(0));
  const keySize = prefix[8];
  if (
    !Number.isSafeInteger(dbSize) ||
    dbSize < 4096 ||
    ![0, 32].includes(keySize) ||
    (await stat(bundle)).size !== 9 + dbSize + keySize
  )
    fail("同步包内容长度不正确。");
  await pipeline(
    createReadStream(bundle, { start: 9, end: 8 + dbSize }),
    createWriteStream(outputDb, { flags: "wx" }),
  );
  if (keySize) {
    const input = await open(bundle, "r");
    const key = Buffer.alloc(32);
    try {
      await input.read(key, 0, 32, 9 + dbSize);
    } finally {
      await input.close();
    }
    await writeFile(outputKey, key, { flag: "wx", mode: 0o600 });
  }
  const db = new DatabaseSync(outputDb, { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      fail("同步包里的数据库未通过完整性检查。");
  } finally {
    db.close();
  }
  return Boolean(keySize);
}
async function exportFile() {
  if (!transferFile || !isAbsolute(transferFile)) fail("请指定导出文件的绝对路径。");
  if (!existsSync(dbPath)) fail(`找不到数据库：${dbPath}`);
  const destination = resolve(transferFile);
  await mkdir(dirname(destination), { recursive: true });
  const work = join(backupDir, `export-${randomUUID()}`);
  await mkdir(work, { recursive: true });
  const snapshot = join(work, "snapshot.db");
  try {
    const source = new DatabaseSync(dbPath, { readOnly: true });
    try { await backup(source, snapshot); } finally { source.close(); }
    await encrypt(snapshot, destination);
    console.log(`加密数据已导出：${destination}`);
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  } finally { await rm(work, { recursive: true, force: true }); }
}
async function importFile() {
  if (!transferFile || !isAbsolute(transferFile)) fail("请指定导入文件的绝对路径。");
  if (await managedServerRunning()) fail("请先停止雷达服务，然后再导入数据。");
  const archive = resolve(transferFile);
  if (!existsSync(archive)) fail("找不到导入文件。");
  const work = join(backupDir, `import-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  await mkdir(work, { recursive: true });
  const bundle = join(work, "bundle.tmp"), importedDb = join(work, "imported.db"), importedKey = join(work, "imported.key");
  let replacing = false;
  try {
    await decrypt(archive, bundle);
    const hasKey = await unpack(bundle, importedDb, importedKey);
    if (existsSync(dbPath)) await copyFile(dbPath, join(work, "previous.db"));
    if (existsSync(`${dbPath}-wal`)) await copyFile(`${dbPath}-wal`, join(work, "previous.db-wal"));
    if (existsSync(keyPath)) await copyFile(keyPath, join(work, "previous.key"));
    await mkdir(dirname(dbPath), { recursive: true });
    await mkdir(dirname(keyPath), { recursive: true });
    replacing = true;
    await copyFile(importedDb, dbPath);
    await rm(`${dbPath}-wal`, { force: true });
    await rm(`${dbPath}-shm`, { force: true });
    if (hasKey) await copyFile(importedKey, keyPath);
    else await rm(keyPath, { force: true });
    console.log(`导入完成；原有数据库和 AI 密钥备份在：${work}`);
  } catch (error) {
    if (replacing) {
      try {
        if (existsSync(join(work, "previous.db"))) await copyFile(join(work, "previous.db"), dbPath);
        else await rm(dbPath, { force: true });
        if (existsSync(join(work, "previous.db-wal"))) await copyFile(join(work, "previous.db-wal"), `${dbPath}-wal`);
        else await rm(`${dbPath}-wal`, { force: true });
        await rm(`${dbPath}-shm`, { force: true });
        if (existsSync(join(work, "previous.key"))) await copyFile(join(work, "previous.key"), keyPath);
        else await rm(keyPath, { force: true });
      } catch (restoreError) { console.error(`自动恢复失败：${restoreError.message}。请从 ${work} 手工恢复。`); }
    }
    throw error;
  } finally {
    await rm(bundle, { force: true });
    await rm(importedDb, { force: true });
    await rm(importedKey, { force: true });
  }
}
async function main() {
  if (!["export-file", "import-file"].includes(action)) fail("用法：node scripts/sync-data.mjs export-file|import-file");
  if (password.length < 12) fail("密码至少需要 12 个字符。");
  if (action === "export-file") await exportFile();
  else await importFile();
}
main().catch((error) => {
  console.error(`数据同步失败：${error.message}`);
  process.exitCode = 1;
});
