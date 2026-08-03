import { exec } from "node:child_process";
import * as net from "node:net";

/**
 * Shared Tor identity-rotation helpers.
 * Extracted from id-command.ts so all rotation paths (manual /id,
 * rate-limit recovery, proxy recovery) use one implementation.
 */

export const TOR_CONTROL_HOST = "127.0.0.1";
export const TOR_CONTROL_PORT = 9051;
export const TOR_PASSWORD = "opencode123";
export const IDENTITY_CHANGE_WAIT_MS = 10_000;
export const MAX_RETRIES = 3;
export const PROXY_URL = "http://127.0.0.1:8888";

/** IP check services in order — if one fails, try the next. */
export const IP_CHECK_SERVICES = [
  "https://api.ipify.org?format=json",
  "https://ifconfig.me/ip",
  "https://icanhazip.com",
];

/**
 * Send one or more commands to Tor control port on a single TCP connection.
 * Returns status lines (250 OK / 515 etc.) for each command.
 */
export function sendTorCommands(...commands: string[]): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const socket = new net.Socket();
    const statusLines: string[] = [];
    let buffer = "";
    let statusCount = 0;

    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error("Tor control timeout"));
    }, 5000);

    socket.connect(TOR_CONTROL_PORT, TOR_CONTROL_HOST, () => {
      socket.write(commands.join("\r\n") + "\r\n");
    });

    socket.on("data", (data: Buffer) => {
      buffer += data.toString("utf-8");

      while (buffer.includes("\r\n")) {
        const newlineIdx = buffer.indexOf("\r\n");
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 2);

        // Skip empty lines (Tor can send leading blank lines)
        if (!line.trim()) continue;

        statusLines.push(line);

        // Count status replies (lines starting with 3-digit code + space)
        if (/^\d{3} /.test(line)) {
          statusCount++;
          if (statusCount >= commands.length) {
            clearTimeout(timeout);
            socket.end();
            break;
          }
        }
      }
    });

    socket.on("end", () => {
      clearTimeout(timeout);
      resolve(statusLines);
    });

    socket.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

/**
 * Try to fetch external IP through the HTTP proxy using a given service URL.
 * Expects JSON response with an "ip" field, or falls back to raw text.
 */
export async function checkIPViaProxy(url: string): Promise<string | null> {
  const psCmd = `try { $r = Invoke-WebRequest -Uri "${url}" -Proxy "${PROXY_URL}" -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop; Write-Output $r.Content } catch { exit 1 }`;

  return new Promise<string | null>((resolve) => {
    exec(
      `powershell -NoProfile -NonInteractive -Command "${psCmd.replace(/"/g, '\\"')}"`,
      { windowsHide: true, timeout: 15000 },
      (_err, stdout) => {
        const trimmed = (stdout ?? "").trim();
        if (!trimmed) { resolve(null); return; }

        // Try JSON first
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const ip = (parsed.ip ?? parsed.query ?? parsed.origin) as string | undefined;
          if (ip) { resolve(ip); return; }
        } catch { /* not JSON — try as raw text */ }

        // Raw text fallback — ensure it looks like an IP
        if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(trimmed)) {
          resolve(trimmed);
        } else {
          resolve(null);
        }
      },
    );
  });
}

/**
 * Get current external IP through the HTTP proxy (Tor HTTPTunnelPort).
 * Tries multiple services in sequence for resilience.
 */
export async function getCurrentIP(): Promise<string | null> {
  for (const url of IP_CHECK_SERVICES) {
    const ip = await checkIPViaProxy(url);
    if (ip) return ip;
  }
  return null;
}

export type IdentityRotationResult =
  | { status: "changed"; oldIp: string; newIp: string; attempts: number }
  | { status: "unchanged"; oldIp: string | null; newIp: string | null; attempts: number }
  | { status: "auth_failed"; message: string | undefined }
  | { status: "newnym_failed"; message: string | undefined };

/**
 * Send NEWNYM to Tor and verify the exit IP actually changed.
 * Retries only when IP verification is possible (old IP was known).
 *
 * @param maxAttempts   how many NEWNYM attempts to run when verification is available (default 3)
 * @param waitMs        delay after NEWNYM before re-checking IP (default 10s)
 */
export async function rotateIdentity(options?: {
  maxAttempts?: number;
  waitMs?: number;
}): Promise<IdentityRotationResult> {
  const maxAttempts = options?.maxAttempts ?? MAX_RETRIES;
  const waitMs = options?.waitMs ?? IDENTITY_CHANGE_WAIT_MS;

  const oldIp = await getCurrentIP();
  const canVerifyIP = oldIp !== null;
  const attemptsToRun = canVerifyIP ? maxAttempts : 1;

  let newIp = oldIp;
  let attempts = 0;

  for (let attempt = 1; attempt <= attemptsToRun; attempt++) {
    attempts = attempt;
    const statusLines = await sendTorCommands(
      `AUTHENTICATE "${TOR_PASSWORD}"`,
      "SIGNAL NEWNYM",
    );

    if (!statusLines[0]?.startsWith("250")) {
      return { status: "auth_failed", message: statusLines[0] };
    }
    if (!statusLines[1]?.startsWith("250")) {
      return { status: "newnym_failed", message: statusLines[1] };
    }

    await new Promise((r) => setTimeout(r, waitMs));

    newIp = await getCurrentIP();
    if (newIp && oldIp && newIp !== oldIp) break;
  }

  if (oldIp && newIp && newIp !== oldIp) {
    return { status: "changed", oldIp, newIp, attempts };
  }
  return { status: "unchanged", oldIp, newIp, attempts };
}
