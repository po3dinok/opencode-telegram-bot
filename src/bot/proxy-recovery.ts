import { logger } from "../utils/logger.js";
import { restartLocalOpencodeServer } from "../opencode/server-restart.js";
import { rotateIdentity } from "./services/tor-rotation.js";
import { ipRotationManager } from "./services/ip-rotation-manager.js";

/** Consecutive proxy errors before auto-recovery triggers. */
const PROXY_ERROR_THRESHOLD = 10;

let consecutiveProxyErrors = 0;

/**
 * Returns the current count of consecutive proxy/network errors.
 */
export function getConsecutiveProxyErrors(): number {
  return consecutiveProxyErrors;
}

/**
 * Resets the proxy error counter. Call this on any successful API call.
 */
export function resetProxyErrors(): void {
  consecutiveProxyErrors = 0;
}

/**
 * Call this when a proxy/network error is detected.
 * When the counter exceeds the threshold, triggers automatic IP rotation —
 * unless another rotation is running or the circuit breaker is open.
 */
export function onProxyError(): void {
  if (ipRotationManager.isRotationInProgress()) {
    logger.debug("[ProxyRecovery] Rotation already in progress, skipping counter");
    return;
  }

  if (ipRotationManager.isSuppressed()) {
    logger.warn(
      `[ProxyRecovery] Circuit breaker open (${ipRotationManager.suppressedRemainingMs()}ms) — skipping rotation`,
    );
    return;
  }

  consecutiveProxyErrors++;

  if (consecutiveProxyErrors >= PROXY_ERROR_THRESHOLD) {
    logger.warn(
      `[ProxyRecovery] Consecutive proxy errors: ${consecutiveProxyErrors}/${PROXY_ERROR_THRESHOLD} — triggering Tor IP rotation`,
    );
    triggerProxyRecovery().catch((error) => {
      logger.error("[ProxyRecovery] Recovery failed:", error);
    });
  } else {
    logger.warn(
      `[ProxyRecovery] Consecutive proxy errors: ${consecutiveProxyErrors}/${PROXY_ERROR_THRESHOLD}`,
    );
  }
}

/**
 * Trigger Tor IP rotation (NEWNYM + IP verification) under the global manager.
 *
 * After a NEWNYM the old Tor circuits are destroyed, so the OpenCode server's
 * keep-alive connections to the API through the proxy are dead — while the
 * local /api/health (proxy-bypassed) still reports healthy. The server must be
 * restarted to re-establish connections over the new circuit; otherwise every
 * API call hangs until timeout and the bot appears unresponsive.
 *
 * Single-flight and the circuit breaker are enforced by IpRotationManager.
 */
export async function triggerProxyRecovery(): Promise<void> {
  const result = await ipRotationManager.runProtected("proxy", async () => {
    logger.info("[ProxyRecovery] Starting Tor IP rotation...");
    const rotation = await rotateIdentity();

    if (rotation.status === "auth_failed") {
      logger.warn("[ProxyRecovery] Tor auth failed:", rotation.message);
      return false;
    }
    if (rotation.status === "newnym_failed") {
      logger.warn("[ProxyRecovery] NEWNYM signal failed:", rotation.message);
      return false;
    }

    if (rotation.status === "changed") {
      logger.info(
        `[ProxyRecovery] IP changed: ${rotation.oldIp} → ${rotation.newIp} (${rotation.attempts} attempts)`,
      );
    } else {
      logger.warn(
        `[ProxyRecovery] IP unchanged after ${rotation.attempts} attempts (was: ${rotation.oldIp ?? "unknown"}, now: ${rotation.newIp ?? "unknown"})`,
      );
    }

    // A NEWNYM that did not change the exit IP is still counted as a successful
    // rotation attempt (the circuit itself rotated); it just wasn't verifiable.
    const restart = await restartLocalOpencodeServer("proxy_recovery");
    if (!restart.success) {
      logger.warn(
        `[ProxyRecovery] Server restart after IP rotation failed: pid=${restart.pid ?? "none"}, reason=${restart.reason ?? "unknown"}`,
      );
      return false;
    }

    return true;
  });

  // Always reset the proxy error counter after an attempt to avoid an
  // immediate re-trigger loop when recovery keeps failing.
  consecutiveProxyErrors = 0;

  if (!result.ran) {
    logger.debug(`[ProxyRecovery] Rotation skipped: ${result.reason}`);
  }
}
