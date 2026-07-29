import { exec } from "node:child_process";
import { promisify } from "node:util";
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

const execAsync = promisify(exec);
const SERVER_READY_TIMEOUT_MS = 10_000;
const SERVER_READY_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_TIMED_OUT = Symbol("health-check-timed-out");

/**
 * Detect if an error from OpenCode API is a provider rate limit (429).
 */
export function isRateLimitError(error: unknown): boolean {
  if (!error) return false;

  // Check for numeric status 429 in various locations
  if (typeof error === "object" && error !== null) {
    const err = error as Record<string, unknown>;
    if (err.status === 429 || err.statusCode === 429) return true;
    if (
      err.error &&
      typeof err.error === "object" &&
      ((err.error as Record<string, unknown>).status === 429 ||
        (err.error as Record<string, unknown>).statusCode === 429)
    )
      return true;
  }

  // Extract message string from various error shapes
  let message = "";
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "object" && error !== null) {
    const err = error as Record<string, unknown>;
    message = (err.message as string) || (err.error as string) || "";
    if (typeof message !== "string") {
      try {
        message = JSON.stringify(error);
      } catch {
        message = String(error);
      }
    }
  } else if (typeof error === "string") {
    message = error;
  }

  const normalized = message.toLowerCase();
  return (
    normalized.includes("429") ||
    normalized.includes("rate limit") ||
    normalized.includes("rate_limit") ||
    normalized.includes("too many requests") ||
    normalized.includes("quota exceeded") ||
    normalized.includes("requests limit") ||
    normalized.includes("retry after") ||
    normalized.includes("free usage") ||
    normalized.includes("subscribe to go")
  );
}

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
 * Send NEWNYM signal to Tor control port (9051).
 * PowerShell implementation for Windows.
 */
async function sendNewnym(): Promise<boolean> {
  const psCmd = `
    $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 9051);
    $s = $c.GetStream();
    $w = New-Object System.IO.StreamWriter($s);
    $r = New-Object System.IO.StreamReader($s);
    $w.WriteLine('AUTHENTICATE "opencode123"');
    $w.Flush();
    $authResp = $r.ReadLine();
    $w.WriteLine('SIGNAL NEWNYM');
    $w.Flush();
    $signalResp = $r.ReadLine();
    $c.Close();
    if ($signalResp -eq '250 OK') { exit 0 } else { exit 1 }
  `;
  try {
    await execAsync(`powershell -NoProfile -Command "${psCmd.replace(/"/g, '\\"')}"`, {
      timeout: 15000,
    });
    return true;
  } catch (err) {
    logger.warn("[RateLimit] NEWNYM signal failed:", err);
    return false;
  }
}

/**
 * Handle rate limit recovery:
 * 1. Change Tor identity (NEWNYM)
 * 2. Restart OpenCode server
 * 3. Notify user on each step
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

  // Step 1: Send NEWNYM signal to Tor
  await bot.api.sendMessage(chatId, t("rate_limit.starting")).catch(() => {});
  const nymOk = await sendNewnym();
  if (!nymOk) {
    await bot.api.sendMessage(chatId, t("rate_limit.newnym_failed")).catch(() => {});
    return false;
  }

  // Step 2: Find and kill the OpenCode server process
  const oldPid = await findServerPid(localTarget.port);
  if (oldPid) {
    await killServerProcess(oldPid, 5000);
    // Brief wait for port release
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  // Step 3: Start the OpenCode server with new identity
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
}
