import type { BallService } from "../services/ballService.js";

export const DEFAULT_RETENTION_INTERVAL_MS = 10 * 60 * 1000;

export class RetentionJob {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly ballService: BallService,
    private readonly retentionHours: number,
    private readonly intervalMs = DEFAULT_RETENTION_INTERVAL_MS,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<void> {
    try {
      const deleted = await this.ballService.pruneOldBalls(this.retentionHours);
      if (deleted > 0) {
        console.info(`Pruned ${deleted} ball(s) older than ${this.retentionHours} hour(s)`);
      }
    } catch (error: unknown) {
      console.error("Ball retention job failed", error);
    }
  }
}
