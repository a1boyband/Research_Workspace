export class TaskQueue {
  private pending: { key: string; work: () => Promise<void> }[] = [];
  private active = new Set<string>();
  constructor(private readonly concurrency = 2) {}
  add(key: string, work: () => Promise<void>) {
    this.pending.push({ key, work });
    this.drain();
  }
  private drain() {
    while (this.active.size < this.concurrency) {
      const index = this.pending.findIndex((task) => !this.active.has(task.key));
      if (index < 0) return;
      const task = this.pending.splice(index, 1)[0];
      this.active.add(task.key);
      void Promise.resolve().then(task.work).catch((error) => console.error("AI task queue failure", error))
        .finally(() => { this.active.delete(task.key); this.drain(); });
    }
  }
}
