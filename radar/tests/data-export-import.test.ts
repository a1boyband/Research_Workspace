import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const script = resolve("scripts/sync-data.mjs");
test("encrypted file transfer preserves SQLite data and key and rejects a wrong password", () => {
  const base = mkdtempSync(join(tmpdir(), "radar-file-transfer-"));
  try {
    const archive = join(base, "transfer.rds");
    const machine = (name: string) => ({ db: join(base, name, "radar.db"), key: join(base, name, "ai.key"), backup: join(base, name, "backups"), state: join(base, name, "server.json") });
    const source = machine("source"), target = machine("target");
    mkdirSync(join(base, "source"), { recursive: true });
    const key = randomBytes(32);
    writeFileSync(source.key, key);
    const db = new DatabaseSync(source.db);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE records(value TEXT); INSERT INTO records VALUES ('original')");
    const run = (action: string, m: ReturnType<typeof machine>, password: string) => spawnSync(process.execPath, [script, action], { encoding: "utf8", timeout: 30_000, env: { ...process.env, RADAR_V2_DB_PATH: m.db, RADAR_AI_KEY_FILE: m.key, RADAR_SYNC_BACKUP_DIR: m.backup, RADAR_SYNC_SERVER_STATE_PATH: m.state, RADAR_SYNC_FILE: archive, RADAR_SYNC_PASSWORD: password } });
    const exported = run("export-file", source, "test-password-1234");
    assert.equal(exported.status, 0, exported.stderr);
    db.close();
    mkdirSync(join(base, "target"), { recursive: true });
    const previous = new DatabaseSync(target.db);
    previous.exec("CREATE TABLE local_data(value TEXT); INSERT INTO local_data VALUES ('keep-in-backup')");
    previous.close();
    const invalid = run("import-file", target, "wrong-password-1234");
    assert.equal(invalid.status, 1);
    const unchanged = new DatabaseSync(target.db, { readOnly: true });
    assert.equal(unchanged.prepare("SELECT value FROM local_data").get()?.value, "keep-in-backup");
    unchanged.close();
    const imported = run("import-file", target, "test-password-1234");
    assert.equal(imported.status, 0, imported.stderr);
    assert.deepEqual(readFileSync(target.key), key);
    const restored = new DatabaseSync(target.db, { readOnly: true });
    assert.equal(restored.prepare("SELECT value FROM records").get()?.value, "original");
    restored.close();
    const backup = readdirSync(target.backup).find((name) => name.startsWith("import-") && existsSync(join(target.backup, name, "previous.db")));
    assert.ok(backup, "previous database is backed up before replacement");
  } finally { rmSync(base, { recursive: true, force: true }); }
});
