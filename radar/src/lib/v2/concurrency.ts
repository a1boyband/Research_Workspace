import type { DatabaseSync } from "node:sqlite";

function concurrency(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 16 ? parsed : fallback;
}

export const companyConcurrency = concurrency(process.env.RADAR_COMPANY_CONCURRENCY, 2);
export const searchConcurrency = 3;

class RequestLimit {
  private active = 0;
  private waiting: Array<() => void> = [];
  constructor(private readonly maximum: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= this.maximum) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    try { return await work(); }
    finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

const aiRequests = new RequestLimit(concurrency(process.env.RADAR_AI_CONCURRENCY, 4));
const opportunityMarketData = new RequestLimit(1);
export const withAiRequest = <T>(work: () => Promise<T>) => aiRequests.run(work);
export const withOpportunityMarketData = <T>(work: () => Promise<T>) => opportunityMarketData.run(work);

/** Run independent units with bounded concurrency, then return in input order. */
export async function mapConcurrent<T, R>(
  items: readonly T[], maximum: number, work: (item: T, index: number) => Promise<R>,
  onComplete?: (result: R, index: number, completed: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0, completed = 0, firstError: unknown;
  const workers = Array.from({ length: Math.min(items.length, Math.max(1, Math.floor(maximum))) }, async () => {
    while (next < items.length && firstError === undefined) {
      const index = next++;
      try {
        const result = await work(items[index], index);
        results[index] = result;
        onComplete?.(result, index, ++completed);
      } catch (error) { firstError = error; }
    }
  });
  await Promise.all(workers);
  if (firstError !== undefined) throw firstError;
  return results;
}

/** Coalesce identical in-flight reads against the same database instance. */
export class InFlightRequests {
  private readonly pending = new WeakMap<DatabaseSync, Map<string, Promise<unknown>>>();

  run<T>(db: DatabaseSync, key: string, work: () => Promise<T>, onJoin?: () => void): Promise<T> {
    let requests = this.pending.get(db);
    if (!requests) { requests = new Map(); this.pending.set(db, requests); }
    const current = requests.get(key);
    if (current) { onJoin?.(); return current as Promise<T>; }
    const task = Promise.resolve().then(work);
    requests.set(key, task);
    void task.finally(() => { if (requests!.get(key) === task) requests!.delete(key); }).catch(() => {});
    return task;
  }
}
