import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

/** Load the project skill on every run: edits invalidate AI checkpoints via the prompt hash. */
export function loadOpportunitySkill(root=process.cwd()) {
  const directory=resolve(root,".agents/skills/radar-opportunity-evidence");
  const files=["SKILL.md","references/data-routes.md","references/response-contract.md"];
  const content=files.map(file=>{
    const value=readFileSync(resolve(directory,file),"utf8");
    if(value.length<50||value.length>20000)throw new Error(`机会研究skill文件长度无效：${file}`);
    return value;
  });
  if(!/^name: radar-opportunity-evidence$/m.test(content[0]))throw new Error("机会研究skill标识不匹配");
  const prompt=content.join("\n\n");
  return {name:"radar-opportunity-evidence",hash:createHash("sha256").update(prompt).digest("hex"),prompt};
}
