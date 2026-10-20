import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { getStore } from "../src/lib/v2/store";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const db = getStore();
const directory = join(process.cwd(), "backups");
mkdirSync(directory, { recursive: true });
const destination = join(
  directory,
  `radar-v2-${new Date().toISOString().replace(/[:.]/g, "-")}.db`,
);
db.prepare("VACUUM INTO ?").run(destination);
db.close();
process.stdout.write(`SQLite backup created: ${destination}\n`);
