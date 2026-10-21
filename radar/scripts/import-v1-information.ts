import { resolve } from "node:path";
import { importV1Information } from "../src/lib/v2/v1-information-import";

const [source, target] = process.argv.slice(2);
if (!source || !target)
  throw new Error(
    "用法：npm run import:v1-information -- <v1数据库路径> <v2数据库路径>",
  );
process.stdout.write(
  `${JSON.stringify(importV1Information(resolve(source), resolve(target)), null, 2)}\n`,
);
