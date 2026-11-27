import { logger } from "../../utils/logger.js";

export const MAX_CONSECUTIVE_ROTATION_FAILURES = 3;
const BREAKER_BASE_BACKOFF_MS = 30_000;
const BREAKER_MAX_BACKOFF_MS = 10 * 60_000;

export type ProtectedRunResult =
  | { ran: true; success: boolean }
  | { ran: false; reason: "busy" | "suppressed" };

export class IpRotationManager {
  private rotationInProgress = false;
  private consecutiveFailures = 0;
  private suppressedUntil = 0;

  isRotationInProgress(): boolean { return this.rotationInProgress; }
  isSuppressed(now: number = Date.now()): boolean { return now < this.suppressedUntil; }
  suppressedRemainingMs(now: number = Date.now()): number {
    return Math.max(0, this.suppressedUntil - now);
  }

  async runProtected(
    label: string,
    action: () => Promise<boolean>,
    options?: { bypassSuppression?: boolean },
  ): Promise<ProtectedRunResult> {
    if (this.rotationInProgress) return { ran: false, reason: "busy" };
    if (!options?.bypassSuppression && this.isSuppressed()) return { ran: false, reason: "suppressed" };

    this.rotationInProgress = true;
    let success = false;
    try {
      try { success = await action(); }
      catch (error) { logger.error(`[IpRotation] "${label}" action threw:`, error); }
      if (success) this.consecutiveFailures = 0;
      else this.recordFailure(label);
      return { ran: true, success };
    } finally {
      this.rotationInProgress = false;
    }
  }

  private recordFailure(label: string): void {
    this.consecutiveFailures++;
    if (this.consecutiveFailures < MAX_CONSECUTIVE_ROTATION_FAILURES) {
      logger.warn(`[IpRotation] "${label}" failed (${this.consecutiveFailures}/${MAX_CONSECUTIVE_ROTATION_FAILURES})`);
      return;
    }
    const extraFailures = this.consecutiveFailures - MAX_CONSECUTIVE_ROTATION_FAILURES;
    const backoff = Math.min(BREAKER_BASE_BACKOFF_MS * 2 ** extraFailures, BREAKER_MAX_BACKOFF_MS);
    this.suppressedUntil = Date.now() + backoff;
    logger.warn(`[IpRotation] Circuit breaker opened for ${backoff}ms`);
  }

  __resetForTests(): void {
    this.rotationInProgress = false;
    this.consecutiveFailures = 0;
    this.suppressedUntil = 0;
  }
}

export const ipRotationManager = new IpRotationManager();
