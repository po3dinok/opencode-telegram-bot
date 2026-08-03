import { Bot, Context } from "grammy";
import { config } from "../../config.js";
import { resolveLocalOpencodeTarget } from "../../opencode/process.js";
import {
  getHealthIfAvailable,
  restartLocalOpencodeServer,
} from "../../opencode/server-restart.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import { rotateIdentity } from "../services/tor-rotation.js";
import { ipRotationManager } from "../services/ip-rotation-manager.js";

// Re-exported from error-detection for backward compatibility (prompt.ts imports it here).
export { isRateLimitError } from "../../opencode/error-detection.js";

/**
 * Handle rate limit recovery:
 * 1. Change Tor identity (NEWNYM) via the shared rotation helper
 * 2. Restart OpenCode server (notifyUnavailable before kill + notifyReady
 *    after, so the ready-lifecycle listener re-subscribes on the fresh server)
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

      // Step 2: Restart the OpenCode server under the new identity. The shared
      // helper does notifyUnavailable → kill → start → waitForReady → notifyReady,
      // which both re-creates API connections over the new Tor circuit and
      // re-subscribes the event stream to the fresh server process.
      const restart = await restartLocalOpencodeServer("rate_limit_recovery");

      if (!restart.success) {
        if (restart.reason === "not_ready") {
          await bot.api
            .sendMessage(chatId, t("rate_limit.not_ready", { pid: restart.pid }))
            .catch(() => {});
        } else {
          await bot.api.sendMessage(chatId, t("rate_limit.start_error")).catch(() => {});
        }
        return false;
      }

      const health = (await getHealthIfAvailable()) as
        | { data?: { version?: string } }
        | undefined;
      await bot.api
        .sendMessage(
          chatId,
          t("rate_limit.success", {
            pid: restart.pid,
            version: health?.data?.version || t("common.unknown"),
          }),
        )
        .catch(() => {});

      logger.info(
        `[RateLimit] Identity changed, server restarted PID=${restart.pid}, port=${localTarget.port}`,
      );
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
