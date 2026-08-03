import { Bot, Context } from "grammy";
import { config } from "../../config.js";
import { opencodeClient } from "../../opencode/client.js";
import {
  findServerPid,
  killServerProcess,
  resolveLocalOpencodeTarget,
  startLocalOpencodeServer,
} from "../../opencode/process.js";
import { opencodeReadyLifecycle } from "../../opencode/ready-lifecycle.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import { rotateIdentity } from "../services/tor-rotation.js";
import { ipRotationManager } from "../services/ip-rotation-manager.js";

// Re-exported from error-detection for backward compatibility (prompt.ts imports it here).
export { isRateLimitError } from "../../opencode/error-detection.js";

const SERVER_READY_TIMEOUT_MS = 10_000;
const SERVER_READY_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_TIMED_OUT = Symbol("health-check-timed-out");

async function healthWithTimeout(
  timeoutMs: number = HEALTH_CHECK_TIMEOUT_MS,
): Promise<unknown | typeof HEALTH_CHECK_TIMED_OUT> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      opencodeClient.global.health({ signal: controller.signal }),
      new Promise<typeof HEALTH_CHECK_TIMED_OUT>((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve(HEALTH_CHECK_TIMED_OUT);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function getHealthIfAvailable(): Promise<unknown> {
  try {
    const result = await healthWithTimeout();
    if (result === HEALTH_CHECK_TIMED_OUT) return null;
    return result;
  } catch {
    return null;
  }
}

async function waitForServerReady(
  maxWaitMs: number = SERVER_READY_TIMEOUT_MS,
): Promise<boolean> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const health = await getHealthIfAvailable();
    if ((health as { data?: { healthy?: boolean } } | null)?.data?.healthy) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, SERVER_READY_POLL_INTERVAL_MS));
  }

  return false;
}

/**
 * Handle rate limit recovery:
 * 1. Change Tor identity (NEWNYM) via the shared rotation helper
 * 2. Restart OpenCode server (with notifyUnavailable before kill so the
 *    ready-lifecycle listener re-subscribes on the subsequent notifyReady)
 * 3. Notify user on each step
 *
 * Runs under the global IpRotationManager (single-flight + circuit breaker).
 *
 * @returns true if recovery was successful, false otherwise
 */
export async function handleRateLimitRecovery(
  bot: Bot<Context>,
  chatId: number,
): Promise<boolean> {
  const localTarget = resolveLocalOpencodeTarget(config.opencode.apiUrl);
  if (!localTarget) {
    // Remote OpenCode server — cannot change identity
    await bot.api.sendMessage(chatId, t("rate_limit.remote")).catch(() => {});
    return false;
  }

  const result = await ipRotationManager.runProtected(
    "rate_limit",
    async () => {
      // Step 1: Send NEWNYM signal to Tor and verify IP change
      await bot.api.sendMessage(chatId, t("rate_limit.starting")).catch(() => {});
      const rotation = await rotateIdentity();
      if (rotation.status === "auth_failed") {
        logger.warn("[RateLimit] Tor auth failed:", rotation.message);
        await bot.api.sendMessage(chatId, t("rate_limit.newnym_failed")).catch(() => {});
        return false;
      }
      if (rotation.status === "newnym_failed") {
        logger.warn("[RateLimit] NEWNYM signal failed:", rotation.message);
        await bot.api.sendMessage(chatId, t("rate_limit.newnym_failed")).catch(() => {});
        return false;
      }
      if (rotation.status === "changed") {
        logger.info(
          `[RateLimit] IP changed: ${rotation.oldIp} → ${rotation.newIp} (${rotation.attempts} attempts)`,
        );
      } else {
        logger.warn(
          `[RateLimit] IP unchanged after ${rotation.attempts} attempts (was: ${rotation.oldIp ?? "unknown"}, now: ${rotation.newIp ?? "unknown"})`,
        );
      }

      // Step 2: Mark server unavailable BEFORE killing so the ready-listener
      // actually re-subscribes on the notifyReady below.
      opencodeReadyLifecycle.notifyUnavailable("rate_limit_recovery");

      // Step 3: Find and kill the OpenCode server process
      const oldPid = await findServerPid(localTarget.port);
      if (oldPid) {
        await killServerProcess(oldPid, 5000);
        // Brief wait for port release
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      // Step 4: Start the OpenCode server with new identity
      const childProcess = startLocalOpencodeServer(localTarget);
      childProcess.once("error", (error: Error) => {
        logger.error("[RateLimit] OpenCode server process failed to start", error);
      });
      const pid = childProcess.pid;
      if (!pid) {
        await bot.api.sendMessage(chatId, t("rate_limit.start_error")).catch(() => {});
        return false;
      }
      childProcess.unref();

      const ready = await waitForServerReady(SERVER_READY_TIMEOUT_MS);
      if (!ready) {
        await bot.api.sendMessage(chatId, t("rate_limit.not_ready", { pid })).catch(() => {});
        return false;
      }

      const health = (await getHealthIfAvailable()) as
        | { data?: { version?: string } }
        | undefined;
      await bot.api
        .sendMessage(
          chatId,
          t("rate_limit.success", {
            pid,
            version: health?.data?.version || t("common.unknown"),
          }),
        )
        .catch(() => {});

      logger.info(
        `[RateLimit] Identity changed, server restarted PID=${pid}, port=${localTarget.port}`,
      );
      await opencodeReadyLifecycle.notifyReady("rate_limit_recovery");
      return true;
    },
  );

  if (!result.ran) {
    if (result.reason === "suppressed") {
      logger.warn("[RateLimit] Recovery skipped — circuit breaker open");
      await bot.api
        .sendMessage(chatId, "⏸ Слишком много неудачных ротаций. Попробуйте позже.")
        .catch(() => {});
    } else if (result.reason === "busy") {
      logger.warn("[RateLimit] Recovery skipped — another rotation in progress");
    }
    return false;
  }

  return result.success;
}
