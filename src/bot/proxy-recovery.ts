import * as net from "node:net";
import { logger } from "../utils/logger.js";

const TOR_CONTROL_HOST = "127.0.0.1";
const TOR_CONTROL_PORT = 9051;
const TOR_PASSWORD = "opencode123";
const IDENTITY_CHANGE_WAIT_MS = 10_000;

/** Consecutive proxy errors before auto-recovery triggers. */
const PROXY_ERROR_THRESHOLD = 10;

let consecutiveProxyErrors = 0;
let recoveryInProgress = false;

/**
 * Returns the current count of consecutive proxy/network errors.
 */
export function getConsecutiveProxyErrors(): number {
  return consecutiveProxyErrors;
}

/**
 * Resets the proxy error counter. Call this on any successful API call.
 */
export function resetProxyErrors(): void {
  consecutiveProxyErrors = 0;
}

/**
 * Call this when a proxy/network error is detected.
 * When the counter exceeds the threshold, triggers automatic IP rotation.
 */
export function onProxyError(): void {
  if (recoveryInProgress) {
    return;
  }

  consecutiveProxyErrors++;

  if (consecutiveProxyErrors >= PROXY_ERROR_THRESHOLD) {
    logger.warn(
      `[ProxyRecovery] Consecutive proxy errors: ${consecutiveProxyErrors}/${PROXY_ERROR_THRESHOLD} — triggering Tor IP rotation`,
    );
    triggerProxyRecovery().catch((error) => {
      logger.error("[ProxyRecovery] Recovery failed:", error);
      recoveryInProgress = false;
    });
  } else {
    logger.warn(
      `[ProxyRecovery] Consecutive proxy errors: ${consecutiveProxyErrors}/${PROXY_ERROR_THRESHOLD}`,
    );
  }
}

/**
 * Send AUTHENTICATE + SIGNAL NEWNYM to Tor control port.
 */
async function sendNewnym(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let buffer = "";
    let authOk = false;
    let signalOk = false;
    let settled = false;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(false);
      }
    }, 5000);

    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.destroy();
      resolve(ok);
    };

    socket.connect(TOR_CONTROL_PORT, TOR_CONTROL_HOST, () => {
      socket.write(`AUTHENTICATE "${TOR_PASSWORD}"\r\n`);
    });

    socket.on("data", (data: Buffer) => {
      buffer += data.toString("utf-8");

      while (buffer.includes("\r\n")) {
        const newlineIdx = buffer.indexOf("\r\n");
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 2);

        if (!line) continue;

        if (!authOk) {
          authOk = line.startsWith("250");
          if (authOk) {
            // Auth succeeded — now send NEWNYM
            socket.write("SIGNAL NEWNYM\r\n");
          } else {
            finish(false);
          }
        } else if (!signalOk) {
          signalOk = line.startsWith("250");
          finish(signalOk);
        }
      }
    });

    socket.on("error", () => finish(false));
    socket.on("end", () => {
      // If we didn't settle by end, both commands may have succeeded
      if (!settled) {
        finish(authOk && signalOk);
      }
    });
  });
}

/**
 * Trigger Tor IP rotation (NEWNYM) and reset error counter.
 * Does NOT restart the OpenCode server — IP rotation only.
 */
export async function triggerProxyRecovery(): Promise<void> {
  if (recoveryInProgress) {
    logger.debug("[ProxyRecovery] Recovery already in progress, skipping");
    return;
  }

  recoveryInProgress = true;
  logger.info("[ProxyRecovery] Starting Tor IP rotation...");

  try {
    const ok = await sendNewnym();
    if (!ok) {
      logger.warn("[ProxyRecovery] NEWNYM signal failed — Tor control port unreachable?");
      // Reset counter to avoid immediate re-trigger, but don't clear errors
      consecutiveProxyErrors = 0;
      return;
    }

    logger.info("[ProxyRecovery] NEWNYM sent, waiting for new identity...");
    await new Promise((r) => setTimeout(r, IDENTITY_CHANGE_WAIT_MS));

    consecutiveProxyErrors = 0;
    logger.info("[ProxyRecovery] Tor IP rotation complete, error counter reset");
  } finally {
    recoveryInProgress = false;
  }
}