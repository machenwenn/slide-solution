export class MediaReadBudget {
  constructor(limit, windowMs = 60_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.reads = [];
    this.reserved = 0;
  }

  prune(now) {
    this.reads = this.reads.filter((timestamp) => timestamp > now - this.windowMs);
  }

  async waitForSlots(count, now = performance.now()) {
    this.prune(now);
    if (this.reads.length + count <= this.limit) return 0;
    const excess = this.reads.length + count - this.limit;
    const oldest = this.reads[Math.max(0, excess - 1)];
    const wait = Math.max(1, oldest + this.windowMs - now + 1);
    await new Promise((resolve) => setTimeout(resolve, wait));
    return wait + await this.waitForSlots(count);
  }

  async reserve(count) {
    this.reserved = 0;
    const wait = await this.waitForSlots(count);
    this.reserved = count;
    return wait;
  }

  async acquire() {
    const now = performance.now();
    this.prune(now);
    if (this.reserved > 0) {
      this.reserved -= 1;
      this.reads.push(now);
      return 0;
    }
    const wait = await this.waitForSlots(1);
    this.reads.push(performance.now());
    return wait;
  }
}
