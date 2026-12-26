export const BALL_STREAM_STALE_TIMEOUT_MS = 10_000;

export class BallStreamWatchdog {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onStale: () => void,
    private readonly timeoutMs = BALL_STREAM_STALE_TIMEOUT_MS,
  ) {}

  start(): void {
    this.reset();
  }

  reportBall(): void {
    this.reset();
  }

  stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private reset(): void {
    this.stop();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onStale();
    }, this.timeoutMs);
  }
}
