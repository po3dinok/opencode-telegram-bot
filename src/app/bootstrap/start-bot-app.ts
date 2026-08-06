import fs from "node:fs/promises";
import { readFile } from "node:fs/promises";

import { cleanupBotRuntime, createBot } from "../../bot/index.js";
import { createScheduledTaskDeliverySender } from "../../bot/messages/scheduled-task-delivery.js";
import { config } from "../../config.js";
import { opencodeAutoRestartService } from "../../opencode/auto-restart.js";
import { opencodeReadyLifecycle } from "../../opencode/ready-lifecycle.js";
import {
  notifyOpencodeReadyIfHealthy,
  registerOpenCodeReadyRefreshHandler,
} from "../../opencode/ready-refresh.js";
import { loadSettings } from "../stores/settings-store.js";
import { scheduledTaskRuntime } from "../services/scheduled-task-runtime-service.js";
import { reconcileStoredModelSelection } from "../services/model-selection-service.js";
import { getRuntimeMode } from "../../runtime/mode.js";
import { getRuntimePaths } from "../../runtime/paths.js";
import { clearServiceStateFile } from "../../runtime/service/manager.js";
import { getServiceStateFilePathFromEnv, isServiceChildProcess } from "../../runtime/service/env.js";
import { getLogFilePath, initializeLogger, logger } from "../../utils/logger.js";
import {
  acquireInstanceLock,
  isTelegramConflictError,
  removeInstanceLock,
} from "../../utils/bot-instance-lock.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import {
  loadHeartbeatSchedule,
  reloadHeartbeatSchedule,
} from "../services/heartbeat-loader-service.js";

const SHUTDOWN_TIMEOUT_MS = 5000;

async function getBotVersion(): Promise<string> {
  try {
    const packageJsonPath = new URL("../../../package.json", import.meta.url);
    const packageJsonContent = await readFile(packageJsonPath, "utf-8");
    const packageJson = JSON.parse(packageJsonContent) as { version?: string };

    return packageJson.version ?? "unknown";
  } catch (error) {
    logger.warn("[App] Failed to read bot version", error);
    return "unknown";
  }
}

export async function startBotApp(): Promise<void> {
  await initializeLogger();

  const mode = getRuntimeMode();
  const runtimePaths = getRuntimePaths();
  const version = await getBotVersion();
  const logFilePath = getLogFilePath();

  logger.info(`Starting OpenCode Telegram Bot v${version}...`);
  logger.info(`Config loaded from ${runtimePaths.envFilePath}`);
  if (logFilePath) {
    logger.info(`Logs are written to ${logFilePath}`);
  }
  logger.info(`Allowed User ID: ${config.telegram.allowedUserId}`);
  logger.debug(`[Runtime] Application start mode: ${mode}`);

  // ── Instance lock: prevent duplicate instances with the same token ──
  // Atomic acquire closes the TOCTOU race (detect-then-write) between two
  // simultaneous starts (VBS Startup + WatchdogSupervisor) that caused
  // Telegram 409 Conflict after reboots.
  const EXIT_DUPLICATE = 7;
  const lockResult = await acquireInstanceLock(config.telegram.token).catch((err) => {
    logger.warn("[App] Could not acquire instance lock, continuing anyway", err);
    return "acquired" as const; // fail-open: never block startup on lock IO errors
  });
  if (lockResult === "duplicate") {
    process.exit(EXIT_DUPLICATE);
    return;
  }

  await loadSettings();
  await reconcileStoredModelSelection();
  registerOpenCodeReadyRefreshHandler();
  const bot = createBot();
  await scheduledTaskRuntime.initialize(
    bot,
    createScheduledTaskDeliverySender(bot.api, config.telegram.allowedUserId),
  );
  safeBackgroundTask({
    taskName: "app.heartbeatLoadSchedule",
    task: loadHeartbeatSchedule,
  });
  safeBackgroundTask({
    taskName: "app.opencodeStartup",
    task: async () => {
      await opencodeAutoRestartService.start();
      await notifyOpencodeReadyIfHealthy("startup");
    },
  });

  const unsubscribeHeartbeatOnReady = opencodeReadyLifecycle.onReady(async () => {
    logger.info("[App] OpenCode ready, reloading HEARTBEAT schedule...");
    await reloadHeartbeatSchedule();
  });

  let shutdownStarted = false;
  let serviceStateCleared = false;
  let shutdownTimeout: ReturnType<typeof setTimeout> | null = null;

  const clearManagedServiceState = async (): Promise<void> => {
    if (!isServiceChildProcess() || serviceStateCleared) {
      return;
    }

    const stateFilePath = getServiceStateFilePathFromEnv();
    if (!stateFilePath) {
      return;
    }

    try {
      await fs.access(stateFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        serviceStateCleared = true;
        return;
      }

      throw error;
    }

    await clearServiceStateFile(stateFilePath);
    serviceStateCleared = true;
  };

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shutdownStarted) {
      return;
    }

    shutdownStarted = true;
    logger.info(`[App] Received ${signal}, shutting down...`);
    unsubscribeHeartbeatOnReady();
    cleanupBotRuntime(`app_shutdown_${signal.toLowerCase()}`);
    opencodeAutoRestartService.stop();
    scheduledTaskRuntime.shutdown();

    shutdownTimeout = setTimeout(() => {
      logger.warn(`[App] Shutdown did not finish in ${SHUTDOWN_TIMEOUT_MS}ms, forcing exit.`);
      process.exit(0);
    }, SHUTDOWN_TIMEOUT_MS);
    shutdownTimeout.unref?.();

    try {
      bot.stop();
    } catch (error) {
      logger.warn("[App] Failed to stop Telegram bot cleanly", error);
    }

    void clearManagedServiceState().catch((error) => {
      logger.warn("[App] Failed to clear managed service state", error);
    });
    void removeInstanceLock();
  };

  const handleSigint = (): void => shutdown("SIGINT");
  const handleSigterm = (): void => shutdown("SIGTERM");
  process.on("SIGINT", handleSigint);
  process.on("SIGTERM", handleSigterm);

  const webhookInfo = await bot.api.getWebhookInfo();
  if (webhookInfo.url) {
    logger.info(`[Bot] Webhook detected: ${webhookInfo.url}, removing...`);
    await bot.api.deleteWebhook();
    logger.info("[Bot] Webhook removed, switching to long polling");
  }

  // ── Start long-polling ────────────────────────────────────────────
  // A Telegram 409 Conflict means ANOTHER instance is already polling with
  // the same bot token — this process is the duplicate. Retrying silently
  // 5×15s (old behavior) only delays the exit and keeps two instances
  // fighting. With the atomic instance lock the loser normally exits with
  // code 7 before ever polling; a 409 here means the lock was bypassed or
  // the lock file was removed externally — log it clearly and exit.
  try {
    await bot.start({
      onStart: (botInfo) => {
        logger.info(`Bot @${botInfo.username} started!`);
        // Notify user that bot has started
        bot.api
          .sendMessage(
            config.telegram.allowedUserId,
            `✅ Бот @${botInfo.username} v${version} запущен`,
          )
          .catch((err: unknown) => logger.warn("[App] Failed to send startup message", err));
      },
    });
  } catch (error) {
    if (isTelegramConflictError(error)) {
      logger.error(
        "[App] Telegram 409 Conflict: another instance is already polling with this bot token. Exiting due to duplicate instance.",
        error,
      );
      // Ensure the lock is cleaned up before exit so the watchdog/surviving
      // instance is not confused by a stale lock file.
      await removeInstanceLock().catch((e) => {
        logger.warn("[App] Failed to remove instance lock", e);
      });
      process.exit(EXIT_DUPLICATE);
    }
    throw error; // non-conflict or after cleanup → outer handler
  } finally {
    process.off("SIGINT", handleSigint);
    process.off("SIGTERM", handleSigterm);
    if (shutdownTimeout) {
      clearTimeout(shutdownTimeout);
      shutdownTimeout = null;
    }
    unsubscribeHeartbeatOnReady();
    cleanupBotRuntime("app_shutdown_complete");
    opencodeAutoRestartService.stop();
    scheduledTaskRuntime.shutdown();
    await clearManagedServiceState().catch((error) => {
      logger.warn("[App] Failed to clear managed service state", error);
    });
    await removeInstanceLock().catch((error) => {
      logger.warn("[App] Failed to remove instance lock", error);
    });
  }
}
