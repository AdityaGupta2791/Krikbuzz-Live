import type { BallService } from "../services/ballService.js";

export class SimulatorTicker {
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private activeTick: Promise<void> | null = null;

  constructor(
    private readonly ballService: BallService,
    private readonly matchId: string,
    private readonly intervalMs: number,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.activeTick) {
      await this.activeTick;
    }
  }

  private schedule(delayMs: number): void {
    if (!this.running) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.activeTick = this.runOnce();
    }, delayMs);
  }

  private async runOnce(): Promise<void> {
    const startedAt = Date.now();
    try {
      await this.ballService.recordNext(this.matchId);
    } catch (error: unknown) {
      console.error(`Simulator tick failed for match "${this.matchId}"`, error);
    } finally {
      this.activeTick = null;
    }

    if (this.running) {
      const elapsed = Date.now() - startedAt;
      this.schedule(Math.max(0, this.intervalMs - elapsed));
    }
  }
}
