export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

export class SlidingWindowRateLimiter {
  private readonly attemptsByKey = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly options: RateLimiterOptions) {
    if (!Number.isInteger(options.limit) || options.limit < 1) {
      throw new Error("Rate limit must be a positive integer");
    }
    if (!Number.isFinite(options.windowMs) || options.windowMs < 1) {
      throw new Error("Rate limit window must be positive");
    }
    this.now = options.now ?? Date.now;
  }

  consume(key: string): boolean {
    const currentTime = this.now();
    const windowStart = currentTime - this.options.windowMs;
    const activeAttempts = (this.attemptsByKey.get(key) ?? [])
      .filter((attemptAt) => attemptAt > windowStart);

    // Rejected attempts count too, so clients cannot probe past the limit.
    activeAttempts.push(currentTime);
    this.attemptsByKey.set(key, activeAttempts);

    if (this.attemptsByKey.size > 10_000) {
      for (const [storedKey, attempts] of this.attemptsByKey) {
        if (attempts.every((attemptAt) => attemptAt <= windowStart)) {
          this.attemptsByKey.delete(storedKey);
        }
      }
    }

    return activeAttempts.length <= this.options.limit;
  }
}
