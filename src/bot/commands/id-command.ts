import { exec } from "node:child_process";
import { promisify } from "node:util";
import { CommandContext, Context } from "grammy";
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
import { editBotText } from "../messages/telegram-text.js";

const execAsync = promisify(exec);
const SERVER_READY_TIMEOUT_MS = 10_000;
const SERVER_READY_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_TIMED_OUT = Symbol("health-check-timed-out");

type HealthCheckResult = Awaited<ReturnType<typeof opencodeClient.global.health>>;

async function healthWithTimeout(
  timeoutMs: number = HEALTH_CHECK_TIMEOUT_MS,
): Promise<HealthCheckResult | typeof HEALTH_CHECK_TIMED_OUT> {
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
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function getHealthIfAvailable(): Promise<HealthCheckResult | null> {
  try {
    const result = await healthWithTimeout();
    if (result === HEALTH_CHECK_TIMED_OUT) {
      return null;
    }

    return result;
  } catch {
    return null;
  }
}

async function waitForServerReady(maxWaitMs: number = SERVER_READY_TIMEOUT_MS): Promise<boolean> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const health = await getHealthIfAvailable();
    if (health?.data?.healthy) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, SERVER_READY_POLL_INTERVAL_MS));
  }

  return false;
}

/**
 * Send NEWNYM signal to Tor control port (9051).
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
    logger.warn("[ID] NEWNYM failed:", err);
    return false;
  }
}

/**
 * Command handler for /id — change Tor identity and restart OpenCode server.
 */
export async function idCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    const localTarget = resolveLocalOpencodeTarget(config.opencode.apiUrl);
    if (!localTarget) {
      await ctx.reply(t("id.remote_configured"));
      return;
    }

    await ctx.reply(t("id.starting"));

    // Step 1: Send NEWNYM signal to Tor
    const nymOk = await sendNewnym();
    if (!nymOk) {
      await ctx.reply(t("id.newnym_failed"));
      return;
    }
    await ctx.reply(t("id.newnym_ok"));

    // Step 2: Find and kill the OpenCode server process
    const oldPid = await findServerPid(localTarget.port);
    if (oldPid) {
      await ctx.reply(t("id.stopping_server", { pid: oldPid }));
      await killServerProcess(oldPid, 5000);
      // Brief wait for port release
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    // Step 3: Start the OpenCode server
    await ctx.reply(t("id.starting_server"));
    const childProcess = startLocalOpencodeServer(localTarget);
    childProcess.once("error", (error) => {
      logger.error("[ID] OpenCode server process failed to start", error);
    });
    const pid = childProcess.pid;
    if (!pid) {
      await ctx.reply(t("id.start_error"));
      return;
    }
    childProcess.unref();

    const ready = await waitForServerReady(SERVER_READY_TIMEOUT_MS);
    if (!ready) {
      await ctx.reply(t("id.started_not_ready", { pid }));
      return;
    }

    const health = (await getHealthIfAvailable())?.data;
    await ctx.reply(
      t("id.success", {
        pid,
        version: health?.version || t("common.unknown"),
      }),
    );
    logger.info(
      `[ID] OpenCode server restarted with new identity, PID=${pid}, port=${localTarget.port}`,
    );
    await opencodeReadyLifecycle.notifyReady("id_restart_success");
  } catch (err) {
    logger.error("[ID] Error in /id command:", err);
    await ctx.reply(t("id.error"));
  }
}
