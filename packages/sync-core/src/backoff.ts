/** C0 4.5: 2, 4, 8, 16, 30 s (same steps as OfflineBanner), with jitter (SR-C16). */
export const BACKOFF_STEPS_MS = [2000, 4000, 8000, 16000, 30000];
export const MAX_RETRY_AFTER_MS = 15 * 60 * 1000;

export class Backoff {
  private attempt = 0;

  constructor(
    private readonly random: () => number = Math.random,
    private readonly steps: number[] = BACKOFF_STEPS_MS,
    private readonly jitter = 0.2,
  ) {}

  /**
   * Delay before the next attempt. `retryAfterSec` (429) is a floor: never earlier than the
   * server asked, capped so a bogus value cannot freeze the queue forever.
   */
  next(retryAfterSec?: number | null): number {
    const step = this.steps[Math.min(this.attempt, this.steps.length - 1)];
    this.attempt += 1;
    const factor = 1 - this.jitter + this.random() * 2 * this.jitter;
    const delay = Math.round(step * factor);
    if (typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      return Math.min(Math.max(delay, Math.ceil(retryAfterSec * 1000)), MAX_RETRY_AFTER_MS);
    }
    return delay;
  }

  reset(): void {
    this.attempt = 0;
  }

  get attempts(): number {
    return this.attempt;
  }
}
