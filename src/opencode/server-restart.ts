import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { opencodeClient } from "./client.js";
import { opencodeReadyLifecycle } from "./ready-lifecycle.js";
import {
  findServerPid,
  killServerProcess,
  resolveLocalOpencodeTarget,
  startLocalOpencodeServer,
  type LocalOpencodeTarget,
} from "./process.js";

const SERVER_READY_TIMEOUT_MS = 10_000;
const SERVER_READY_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_TIMED_OUT = Symbol("health-check-timed-out");
const KILL_WAIT_MS = 2_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

export async function getHealthIfAvailable(): Promise<unknown> {
  try {
    const result = await healthWithTimeout();
    if (result === HEALTH_CHECK_TIMED_OUT) return null;
    return result;
  } catch {
    return null;
  }
}

export async function waitForServerReady(
  maxWaitMs: number = SERVER_READY_TIMEOUT_MS,
): Promise<boolean> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const health = await getHealthIfAvailable();
    if ((health as { data?: { healthy?: boolean } } | null)?.data?.healthy) {
      return true;
    }
    await sleep(SERVER_READY_POLL_INTERVAL_MS);
  }

  return false;
}

export interface LocalServerRestartResult {
  success: boolean;
  pid: number | null;
  reason?: "no_target" | "no_pid" | "not_ready";
}

/**
 * Restart the local OpenCode server with a full ready-lifecycle round-trip:
 * notifyUnavailable → kill old process → start new one → wait for ready → notifyReady.
 *
 * The notifyUnavailable/notifyReady pair matters: after a Tor IP rotation the
 * old server keeps dead keep-alive connections to the API through the previous
 * Tor circuit, while /api/health (a local, proxy-bypassed call) still reports
 * healthy. Restarting the server forces it to re-establish connections over the
 * new circuit. The lifecycle round-trip also makes the ready-listener re-subscribe
 * the SSE event stream to the fresh server process.
 *
 * @param reason - label for lifecycle notifications and logs
 * @param target - optional explicit target; resolved from config when omitted
 */
export async function restartLocalOpencodeServer(
  reason: string,
  target?: LocalOpencodeTarget,
): Promise<LocalServerRestartResult> {
  const localTarget = target ?? resolveLocalOpencodeTarget(config.opencode.apiUrl);
  if (!localTarget) {
    logger.warn(
      `[ServerRestart] Cannot resolve local OpenCode target (OPENCODE_API_URL=${config.opencode.apiUrl}) — aborting restart`,
    );
    return { success: false, pid: null, reason: "no_target" };
  }

  // Mark server unavailable BEFORE killing so the ready-listener
  // actually re-subscribes on the notifyReady below.
  opencodeReadyLifecycle.notifyUnavailable(reason);

  const oldPid = await findServerPid(localTarget.port);
  if (oldPid) {
    logger.info(`[ServerRestart] Killing old server process ${oldPid} (port=${localTarget.port})`);
    await killServerProcess(oldPid, 5000);
    // Brief wait for port release
    await sleep(KILL_WAIT_MS);
  }

  const childProcess = startLocalOpencodeServer(localTarget);
  childProcess.once("error", (error: Error) => {
    logger.error("[ServerRestart] OpenCode server process failed to start", error);
  });
  const pid = childProcess.pid ?? null;
  if (!pid) {
    logger.error("[ServerRestart] OpenCode server started without a PID");
    return { success: false, pid: null, reason: "no_pid" };
  }
  childProcess.unref();

  const ready = await waitForServerReady(SERVER_READY_TIMEOUT_MS);
  if (!ready) {
    logger.warn(
      `[ServerRestart] OpenCode server started but did not become ready: pid=${pid}, port=${localTarget.port}`,
    );
    return { success: false, pid, reason: "not_ready" };
  }

  logger.info(
    `[ServerRestart] OpenCode server restarted and healthy: pid=${pid}, port=${localTarget.port}, reason=${reason}`,
  );
  await opencodeReadyLifecycle.notifyReady(reason);
  return { success: true, pid };
}
