import { logger } from "../../utils/logger.js";

/**
 * Global single-flight lock + circuit breaker for Tor IP rotations.
 *
 * All rotation paths (manual /id, rate-limit recovery, proxy recovery) go
 * through this manager so that:
 *   1. Two rotations never run concurrently (single-flight).
 *   2. Repeated failed rotations open a circuit breaker: further automatic
 *      rotations are suppressed for a backoff period, giving the stack
 *      (Tor, proxy, OpenCode server) time to recover on its own.
 */

/** Consecutive rotation failures before the circuit breaker opens. */
export const MAX_CONSECUTIVE_ROTATION_FAILURES = 3;
/** Base backoff when the breaker opens (doubles per extra failure). */
const BREAKER_BASE_BACKOFF_MS = 30_000;
/** Upper bound for the backoff period. */
const BREAKER_MAX_BACKOFF_MS = 10 * 60_000;

export type ProtectedRunResult =
  | { ran: true; success: boolean }
  | { ran: false; reason: "busy" | "suppressed" };

export class IpRotationManager {
  private rotationInProgress = false;
  private consecutiveFailures = 0;
  private suppressedUntil = 0;

  isRotationInProgress(): boolean {
    return this.rotationInProgress;
  }

  isSuppressed(now: number = Date.now()): boolean {
    return now < this.suppressedUntil;
  }

  suppressedRemainingMs(now: number = Date.now()): number {
    return Math.max(0, this.suppressedUntil - now);
  }

  /**
   * Runs a rotation action under the single-flight lock and circuit breaker.
   *
   * @param label             human-readable name for logs (e.g. "id_change")
   * @param action            the rotation itself; must return true on success
   * @param options.bypassSuppression  when true, ignores the circuit breaker
   *                          (used for user-initiated /id, never for auto-recovery)
   */
  async runProtected(
    label: string,
    action: () => Promise<boolean>,
    options?: { bypassSuppression?: boolean },
  ): Promise<ProtectedRunResult> {
    if (this.rotationInProgress) {
      logger.warn(
        `[IpRotation] "${label}" skipped — another rotation is already in progress`,
      );
      return { ran: false, reason: "busy" };
    }

    if (!options?.bypassSuppression && this.isSuppressed()) {
      logger.warn(
        `[IpRotation] "${label}" skipped — circuit breaker open, backoff ${this.suppressedRemainingMs()}ms`,
      );
      return { ran: false, reason: "suppressed" };
    }

    this.rotationInProgress = true;
    let success = false;
    try {
      try {
        success = await action();
      } catch (err) {
        logger.error(`[IpRotation] "${label}" action threw:`, err);
        success = false;
      }

      if (success) {
        if (this.consecutiveFailures > 0) {
          logger.info("[IpRotation] Rotation succeeded, resetting failure counter");
        }
        this.consecutiveFailures = 0;
      } else {
        this.recordFailure(label);
      }
      return { ran: true, success };
    } finally {
      this.rotationInProgress = false;
    }
  }

  private recordFailure(label: string): void {
    this.consecutiveFailures++;
    if (this.consecutiveFailures < MAX_CONSECUTIVE_ROTATION_FAILURES) {
      logger.warn(
        `[IpRotation] Rotation "${label}" failed (${this.consecutiveFailures}/${MAX_CONSECUTIVE_ROTATION_FAILURES} consecutive)`,
      );
      return;
    }

    const extraFailures = this.consecutiveFailures - MAX_CONSECUTIVE_ROTATION_FAILURES;
    const backoff = Math.min(
      BREAKER_BASE_BACKOFF_MS * 2 ** extraFailures,
      BREAKER_MAX_BACKOFF_MS,
    );
    this.suppressedUntil = Date.now() + backoff;
    logger.warn(
      `[IpRotation] Circuit breaker opened after ${this.consecutiveFailures} consecutive failures — automatic rotations suppressed for ${backoff}ms`,
    );
  }

  /** Test/utility hook: reset manager state between tests or after recovery. */
  __resetForTests(): void {
    this.rotationInProgress = false;
    this.consecutiveFailures = 0;
    this.suppressedUntil = 0;
  }
}

export const ipRotationManager = new IpRotationManager();
