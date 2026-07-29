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
  detectDuplicateInstance,
  isTelegramConflictError,
  removeInstanceLock,
  writeInstanceLock,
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
  const EXIT_DUPLICATE = 7;
  if (await detectDuplicateInstance(config.telegram.token)) {
    process.exit(EXIT_DUPLICATE);
    return;
  }
  await writeInstanceLock(config.telegram.token).catch((err) => {
    logger.warn("[App] Could not write instance lock", err);
  });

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

  // ── Start long-polling with 409 Conflict retry ──────────────────
  const CONFLICT_RETRY_DELAY_MS = 15_000;
  const CONFLICT_MAX_RETRIES = 5;

    try {
    for (let attempt = 1; ; attempt++) {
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
        break; // success → exit retry loop
      } catch (error) {
        if (isTelegramConflictError(error) && attempt <= CONFLICT_MAX_RETRIES) {
          logger.warn(
            `[App] Telegram 409 Conflict (attempt ${attempt}/${CONFLICT_MAX_RETRIES}), retrying in ${CONFLICT_RETRY_DELAY_MS}ms`,
            error,
          );
          await new Promise((r) => setTimeout(r, CONFLICT_RETRY_DELAY_MS));
          continue;
        }
        throw error; // non-retryable or exhausted → let the outer catch handle it
      }
    }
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
