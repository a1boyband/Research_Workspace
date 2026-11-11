/** Explicit company aliases only; similar business names must not be merged by guesswork. */
const aliases: Record<string, string> = {
  "英伟达": "nvidia",
  "nvidia": "nvidia",
  "波士顿动力": "boston dynamics",
  "boston dynamics": "boston dynamics",
  "figure ai": "figure",
  "智元机器人": "智元",
  "日本电气硝子": "nsg",
  "库卡": "kuka",
  "neura robotics": "neura",
  "samsung e-m": "samsung electro-mechanics",
  "abb robotics": "abb",
  "bmw": "bmw group",
  "梅卡曼德机器人": "mech-mind robotics",
  "梅卡曼德": "mech-mind robotics",
  "宁波柯力传感科技股份有限公司": "柯力传感",
  "苏州德龙激光股份有限公司": "德龙激光",
  "深圳市雷赛智能控制股份有限公司": "雷赛智能",
};

export function companyIdentityKey(name: string): string {
  const key = name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return aliases[key] || key;
}

/** Keep the first spelling, so manually confirmed names win over AI aliases. */
export function distinctCompanyNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => name.trim()).filter((name) => {
    const key = companyIdentityKey(name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
