export function forecastEstimateUsable(value: {
  estimate?: unknown;
  scope?: unknown;
  period?: unknown;
  caveat?: unknown;
}) {
  if (!value.estimate || !value.scope || !value.period) return false;
  return !/不一致|冲突|无法核实|矛盾|inconsistent|conflict/i.test(String(value.caveat || ""));
}
