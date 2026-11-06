/** Opportunity research starts from confirmed technical core winners. */
export function investmentCandidates<T extends { ticker: string; quadrant: string }>(
  profiles: T[],
): T[] {
  return profiles.filter((profile) => profile.quadrant === "核心赢家");
}

/** Restore a deliberate click first; otherwise choose any profile. */
export function chooseProfile<T extends { ticker: string }>(
  profiles: T[],
  lastClickedTicker: string | null,
  random: () => number = Math.random,
): T | undefined {
  const lastClicked = profiles.find((profile) => profile.ticker === lastClickedTicker);
  if (lastClicked) return lastClicked;
  const pool = profiles;
  if (!pool.length) return undefined;
  return pool[Math.min(pool.length - 1, Math.floor(Math.max(0, random()) * pool.length))];
}
