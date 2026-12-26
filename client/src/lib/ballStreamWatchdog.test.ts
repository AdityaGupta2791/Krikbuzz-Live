import { afterEach, describe, expect, it, vi } from "vitest";
import { BallStreamWatchdog } from "./ballStreamWatchdog.js";

describe("ball stream watchdog", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks a stream stale when no ball arrives before the timeout", () => {
    vi.useFakeTimers();
    const onStale = vi.fn();
    const watchdog = new BallStreamWatchdog(onStale, 10_000);

    watchdog.start();
    vi.advanceTimersByTime(9_999);
    expect(onStale).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onStale).toHaveBeenCalledOnce();
  });

  it("resets its timeout for every ball and stops cleanly", () => {
    vi.useFakeTimers();
    const onStale = vi.fn();
    const watchdog = new BallStreamWatchdog(onStale, 10_000);

    watchdog.start();
    vi.advanceTimersByTime(8_000);
    watchdog.reportBall();
    vi.advanceTimersByTime(8_000);
    expect(onStale).not.toHaveBeenCalled();

    watchdog.stop();
    vi.advanceTimersByTime(10_000);
    expect(onStale).not.toHaveBeenCalled();
  });
});
