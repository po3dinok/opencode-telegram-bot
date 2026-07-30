import * as net from "node:net";
import { config } from "../config.js";
import { opencodeClient } from "../opencode/client.js";
import { logger } from "../utils/logger.js";

const CHECK_INTERVAL_MS = 60_000;
const PROXY_HOST = "127.0.0.1";
const PROXY_PORT = 8888;
const CHECK_TIMEOUT_MS = 5_000;

type HealthStatus = "unknown" | "healthy" | "unhealthy";

interface HealthState {
  server: HealthStatus;
  proxy: HealthStatus;
}

let checkTimer: ReturnType<typeof setInterval> | null = null;
let state: HealthState = { server: "unknown", proxy: "unknown" };

async function checkOpencodeServer(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

    const { data, error } = await opencodeClient.global.health();
    clearTimeout(timeout);

    return !error && data?.healthy === true;
  } catch {
    return false;
  }
}

function checkProxy(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    const timeout = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, CHECK_TIMEOUT_MS);

    socket.once("connect", () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(true);
    });

    socket.once("error", () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(false);
    });

    socket.connect(PROXY_PORT, PROXY_HOST);
  });
}

function logTransition(name: string, oldStatus: HealthStatus, newStatus: HealthStatus): void {
  if (oldStatus === newStatus) return;

  if (newStatus === "unhealthy") {
    logger.warn(`[HealthCheck] ${name} is DOWN (was ${oldStatus})`);
  } else if (oldStatus === "unhealthy" && newStatus === "healthy") {
    logger.info(`[HealthCheck] ${name} recovered`);
  }
}

async function runChecks(): Promise<void> {
  // OpenCode server
  const serverOk = await checkOpencodeServer();
  const newServer: HealthStatus = serverOk ? "healthy" : "unhealthy";
  logTransition("OpenCode Server", state.server, newServer);
  state.server = newServer;

  // Proxy
  const proxyOk = await checkProxy();
  const newProxy: HealthStatus = proxyOk ? "healthy" : "unhealthy";
  logTransition("Proxy (127.0.0.1:8888)", state.proxy, newProxy);
  state.proxy = newProxy;
}

export function startHealthChecks(): void {
  if (checkTimer) return;

  logger.info("[HealthCheck] Starting health checks (interval: 60s)");

  runChecks().catch((error) => {
    logger.error("[HealthCheck] Initial check failed:", error);
  });

  checkTimer = setInterval(() => {
    runChecks().catch((error) => {
      logger.error("[HealthCheck] Check cycle failed:", error);
    });
  }, CHECK_INTERVAL_MS);
  checkTimer.unref?.();
}

export function stopHealthChecks(): void {
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  state = { server: "unknown", proxy: "unknown" };
}
