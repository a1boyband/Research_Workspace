type Watch = { technologyId: string; ticker: string; watched: boolean };

/** Core winners plus explicitly watched stocks remain eligible for opportunity research. */
export function investmentCandidates<T extends { ticker: string; quadrant: string }>(
  profiles: T[], watches: Watch[], technologyId: string,
): T[] {
  const watched = new Set(watches.filter((item) => item.technologyId === technologyId && item.watched).map((item) => item.ticker));
  const core = profiles.filter((item) => item.quadrant === "核心赢家");
  return core.length ? profiles.filter((item) => item.quadrant === "核心赢家" || watched.has(item.ticker)) : profiles;
}

/** Restore a deliberate click first; otherwise choose one watched profile, then any profile. */
export function chooseProfile<T extends { ticker: string }>(
  profiles: T[],
  watches: Watch[],
  technologyId: string,
  lastClickedTicker: string | null,
  random: () => number = Math.random,
): T | undefined {
  const lastClicked = profiles.find((profile) => profile.ticker === lastClickedTicker);
  if (lastClicked) return lastClicked;
  const watchedTickers = new Set(watches.filter((item) =>
    item.technologyId === technologyId && item.watched).map((item) => item.ticker));
  const candidates = profiles.filter((profile) => watchedTickers.has(profile.ticker));
  const pool = candidates.length ? candidates : profiles;
  if (!pool.length) return undefined;
  return pool[Math.min(pool.length - 1, Math.floor(Math.max(0, random()) * pool.length))];
}
