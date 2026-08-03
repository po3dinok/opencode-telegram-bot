import * as http from "node:http";
import { exec } from "node:child_process";
import { CommandContext, Context } from "grammy";
import { config } from "../../config.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import {
  findServerPid,
  killServerProcess,
  resolveLocalOpencodeTarget,
  startLocalOpencodeServer,
} from "../../opencode/process.js";
import { opencodeReadyLifecycle } from "../../opencode/ready-lifecycle.js";
import {
  getCurrentIP,
  rotateIdentity,
  type IdentityRotationResult,
} from "../services/tor-rotation.js";
import { ipRotationManager } from "../services/ip-rotation-manager.js";

const DELETE_PROGRESS_AFTER_MS = 3_000;

/** Health check OpenCode server via HTTP GET — must return 200 + healthy. */
function serverHealthCheck(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 4000 }, (res) => {
      let body = "";
      res.on("data", (chunk: string) => { body += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body) as Record<string, unknown>;
          // OpenCode health returns { data: { healthy: true } } or { healthy: true }
          const data = (parsed?.data as Record<string, unknown>) ?? parsed;
          resolve(data?.healthy === true);
        } catch {
          resolve(res.statusCode === 200);
        }
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

/** Kill any opencode serve process holding our port (uses project's process utilities). */
async function killOldServer(port: number): Promise<void> {
  // Try primary method: find via netstat + kill
  const pid = await findServerPid(port);
  if (pid) {
    logger.info(`[ID] Killing server process ${pid}...`);
    await killServerProcess(pid);
    await new Promise((r) => setTimeout(r, 2000));
  }

  // Verify port is actually free. If not, try aggressive cleanup via PowerShell.
  const stillListening = await serverHealthCheck(port);
  if (stillListening) {
    logger.warn("[ID] Port still in use after taskkill — trying aggressive cleanup");
    exec(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"`,
      { windowsHide: true, timeout: 10000 },
      () => {
        // Best effort
      },
    );
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** Start a fresh opencode serve and wait until healthy. */
async function startFreshServer(port: number): Promise<boolean> {
  const target = resolveLocalOpencodeTarget(config.opencode.apiUrl);
  if (!target) {
    logger.error("[ID] Cannot resolve local OpenCode target for start");
    return false;
  }

  startLocalOpencodeServer(target);

  // Wait up to 30s for health
  for (let i = 0; i < 15; i++) {
    const ok = await serverHealthCheck(port);
    if (ok) {
      opencodeReadyLifecycle.notifyReady("id-command");
      return true;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** Map an identity-rotation outcome to a short user-facing log note (no messages sent). */
function logRotationOutcome(result: IdentityRotationResult): void {
  switch (result.status) {
    case "changed":
      logger.info(
        `[ID] IP changed: ${result.oldIp} → ${result.newIp} (${result.attempts} attempts)`,
      );
      break;
    case "unchanged":
      if (result.oldIp) {
        logger.warn(
          `[ID] IP unchanged after ${result.attempts} attempts (was: ${result.oldIp}, now: ${result.newIp ?? "unknown"})`,
        );
      } else {
        logger.info("[ID] NEWNYM sent (IP verification unavailable)");
      }
      break;
    case "auth_failed":
      logger.error(`[ID] Tor auth failed: ${result.message}`);
      break;
    case "newnym_failed":
      logger.error(`[ID] Tor NEWNYM failed: ${result.message}`);
      break;
  }
}

/**
 * Execute the full id-change sequence (Tor NEWNYM + server restart) under the
 * global rotation manager (single-flight + circuit breaker).
 *
 * @param sendMessage   — callback to deliver user-facing messages (e.g. ctx.reply or bot.api.sendMessage).
 *                        Should return the message_id so progress messages can be auto‑deleted.
 * @param deleteMessage — optional callback to delete a previously sent message by its id.
 *                        When provided, all progress messages (except the final ✅) are deleted
 *                        3 s after a successful completion.
 * @param options.bypassSuppression — allow rotation even when the circuit breaker is open
 *                        (user-initiated /id only).
 * @returns true when the rotation + server restart completed successfully.
 */
export async function executeIdChange(
  sendMessage: (text: string) => Promise<number | undefined>,
  deleteMessage?: (messageId: number) => Promise<void>,
  options?: { bypassSuppression?: boolean },
): Promise<boolean> {
  const progressMessageIds: number[] = [];
  const track = async (text: string): Promise<void> => {
    const mid = await sendMessage(text);
    if (mid !== undefined) {
      progressMessageIds.push(mid);
    }
  };

  const scheduleDeleteProgress = (): void => {
    if (!deleteMessage || progressMessageIds.length === 0) return;
    const ids = [...progressMessageIds];
    setTimeout(async () => {
      for (const mid of ids) {
        try {
          await deleteMessage(mid);
        } catch {
          // Best effort — ignore deletion failures.
        }
      }
    }, DELETE_PROGRESS_AFTER_MS);
  };

  const result = await ipRotationManager.runProtected(
    "id_change",
    async () => {
      const target = resolveLocalOpencodeTarget(config.opencode.apiUrl);
      if (!target) {
        logger.warn("[ID] Cannot resolve local OpenCode target — aborting rotation");
        await track("⚠️ Не удалось определить локальный сервер OpenCode");
        return false;
      }

      await track("🔄 Меняю IP и перезапускаю сервер...");

      // Step 1: Get current IP and show it to the user
      const oldIP = await getCurrentIP();
      if (oldIP) {
        await track(`🌐 Текущий IP: \`${oldIP}\``);
        logger.info(`[ID] Current IP: ${oldIP}`);
      } else {
        await track("⚠️ Не удалось определить текущий IP");
        logger.warn("[ID] Could not determine current IP — will try NEWNYM once anyway");
      }

      // Step 2: Change Tor identity (retry only if we can verify IP changed)
      const rotation = await rotateIdentity();
      logRotationOutcome(rotation);
      if (rotation.status === "auth_failed") {
        await track("⚠️ Ошибка авторизации в Tor");
        return false;
      }
      if (rotation.status === "newnym_failed") {
        await track("⚠️ Ошибка смены личности Tor");
        return false;
      }

      // Step 3: Restart OpenCode server
      logger.info("[ID] Restarting OpenCode server...");
      opencodeReadyLifecycle.notifyUnavailable("id-command-restart");
      await killOldServer(target.port);
      const started = await startFreshServer(target.port);

      if (!started) {
        await track("⚠️ IP изменён, но сервер не запустился. Запусти вручную.");
        logger.error("[ID] Server failed to start after restart");
        return false;
      }

      logger.info("[ID] Server restarted and healthy");
      const newIP = rotation.newIp;
      const oldIpShown = rotation.oldIp ?? oldIP ?? "недоступен";
      if (rotation.status === "changed") {
        await sendMessage(`✅ Готово. IP: \`${oldIpShown}\` → \`${newIP}\``);
      } else {
        const displayIP = newIP ?? oldIP ?? "недоступен";
        await sendMessage(`✅ Сервер перезапущен. IP: \`${displayIP}\` (не изменился)`);
      }

      // On full success, delete all progress messages after a short delay.
      scheduleDeleteProgress();
      return true;
    },
    { bypassSuppression: options?.bypassSuppression },
  );

  if (!result.ran) {
    if (result.reason === "busy") {
      await sendMessage("⏳ Ротация уже выполняется. Подождите.").catch(() => {});
    } else if (result.reason === "suppressed") {
      logger.warn("[ID] Rotation skipped — circuit breaker open");
      await sendMessage("⏸ Слишком много неудачных ротаций. Попробуйте позже.").catch(() => {});
    }
    return false;
  }

  return result.success;
}

/**
 * Command handler for /id — change Tor identity + restart OpenCode server.
 * User-initiated, so it bypasses the circuit breaker.
 */
export async function idCommand(ctx: CommandContext<Context>): Promise<void> {
  const chatId = ctx.chat?.id;
  await executeIdChange(
    async (text) => {
      const msg = await ctx.reply(text);
      return msg?.message_id;
    },
    chatId
      ? async (messageId) => {
          await ctx.api.deleteMessage(chatId, messageId).catch(() => {});
        }
      : undefined,
    { bypassSuppression: true },
  );
}
