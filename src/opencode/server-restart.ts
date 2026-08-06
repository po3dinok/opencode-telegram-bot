import * as http from "node:http";
import { exec } from "node:child_process";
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

const SERVER_READY_TIMEOUT_MS = 30_000;
const SERVER_READY_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_TIMED_OUT = Symbol("health-check-timed-out");
const KILL_WAIT_MS = 2_000;
const PORT_FREE_POLL_INTERVAL_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Raw HTTP health check (proxy-bypassed local call). true when the server answers 200 + healthy. */
function serverHealthCheck(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 4000 }, (res) => {
      let body = "";
      res.on("data", (chunk: string) => { body += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body) as Record<string, unknown>;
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

/**
 * Kill the old server and make sure the port is actually released BEFORE starting
 * a fresh one. A plain taskkill may leave the port bound (child tree not fully
 * gone), and spawning a new server onto a still-bound port fails silently or
 * attaches to the dead process — the classic "лёгкий перезапуск не работает
 * стабильно" failure. So after the kill we verify the port is free, and if it is
 * still listening we force-clean the owning process via PowerShell.
 */
async function killOldServerFreePort(port: number): Promise<void> {
  const pid = await findServerPid(port);
  if (pid) {
    logger.info(`[ServerRestart] Killing old server process ${pid} (port=${port})`);
    await killServerProcess(pid, 5000);
    await sleep(KILL_WAIT_MS);
  }

  // Verify the port is actually free. If not, try aggressive cleanup via PowerShell.
  if (await serverHealthCheck(port)) {
    logger.warn(`[ServerRestart] Port ${port} still in use after taskkill — trying aggressive cleanup`);
    await new Promise<void>((resolve) => {
      exec(
        `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"`,
        { windowsHide: true, timeout: 10000 },
        () => resolve(),
      );
    });
    await sleep(3000);
  }

  // Keep polling until the port is really free (bounded; some OSs hold sockets briefly).
  const start = Date.now();
  while (Date.now() - start < 15_000) {
    if (!(await serverHealthCheck(port))) {
      break;
    }
    await sleep(PORT_FREE_POLL_INTERVAL_MS);
  }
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
 * Fully restart the local OpenCode server: kill + verify the port is free (with
 * aggressive cleanup if needed) + start fresh + wait until healthy. The same full
 * cycle the /id command uses — the lightweight variant (kill then spawn immediately)
 * is unreliable because the port may still be bound after taskkill, and spawning
 * onto a bound port silently fails or attaches to the dead process.
 *
 * Full ready-lifecycle round-trip: notifyUnavailable → kill → start → wait ready → notifyReady.
 * The notifyUnavailable/notifyReady pair matters after a Tor IP rotation: the old
 * server keeps dead keep-alive connections to the API through the previous Tor
 * circuit, while /api/health (a local, proxy-bypassed call) still reports healthy.
 * Restarting forces the server to re-establish connections over the new circuit,
 * and the lifecycle round-trip re-subscribes the SSE event stream to the fresh process.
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

  // Full kill: make sure the port is actually released before starting a fresh server.
  await killOldServerFreePort(localTarget.port);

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
