import { exec } from "node:child_process";
import * as net from "node:net";
import * as http from "node:http";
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

const TOR_CONTROL_HOST = "127.0.0.1";
const TOR_CONTROL_PORT = 9051;
const TOR_PASSWORD = "opencode123";
const IDENTITY_CHANGE_WAIT_MS = 10_000;
const MAX_RETRIES = 3;
const OC_PORT = 4097;
const DELETE_PROGRESS_AFTER_MS = 3_000;

/**
 * Send one or more commands to Tor control port on a single TCP connection.
 * Returns status lines (250 OK / 515 etc.) for each command.
 */
function sendTorCommands(...commands: string[]): Promise<string[]> {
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
async function checkIPViaProxy(url: string): Promise<string | null> {
  const psCmd = `try { $r = Invoke-WebRequest -Uri "${url}" -Proxy "http://127.0.0.1:8888" -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop; Write-Output $r.Content } catch { exit 1 }`;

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

/** IP check services in order — if one fails, try the next. */
const IP_CHECK_SERVICES = [
  "https://api.ipify.org?format=json",
  "https://ifconfig.me/ip",
  "https://icanhazip.com",
];

/**
 * Get current external IP through the HTTP proxy (Tor HTTPTunnelPort).
 * Tries multiple services in sequence for resilience.
 */
async function getCurrentIP(): Promise<string | null> {
  for (const url of IP_CHECK_SERVICES) {
    const ip = await checkIPViaProxy(url);
    if (ip) return ip;
  }
  return null;
}

/** Health check OpenCode server via HTTP GET — must return 200 + healthy. */
function serverHealthCheck(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(`http://127.0.0.1:${OC_PORT}/api/health`, { timeout: 4000 }, (res) => {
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
async function killOldServer(): Promise<void> {
  const target = resolveLocalOpencodeTarget(config.opencode.apiUrl);
  if (!target) {
    logger.warn("[ID] Cannot resolve local OpenCode target — skipping kill");
    return;
  }

  // Try primary method: find via netstat + kill
  const pid = await findServerPid(target.port);
  if (pid) {
    logger.info(`[ID] Killing server process ${pid}...`);
    await killServerProcess(pid);
    await new Promise((r) => setTimeout(r, 2000));
  }

  // Verify port is actually free. If not, try aggressive cleanup via PowerShell.
  const stillListening = await serverHealthCheck();
  if (stillListening) {
    logger.warn("[ID] Port still in use after taskkill — trying aggressive cleanup");
    exec(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${OC_PORT} -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"`,
      { windowsHide: true, timeout: 10000 },
      () => {
        // Best effort
      },
    );
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** Start a fresh opencode serve and wait until healthy. */
async function startFreshServer(): Promise<boolean> {
  const target = resolveLocalOpencodeTarget(config.opencode.apiUrl);
  if (!target) {
    logger.error("[ID] Cannot resolve local OpenCode target for start");
    return false;
  }

  startLocalOpencodeServer(target);

  // Wait up to 30s for health
  for (let i = 0; i < 15; i++) {
    const ok = await serverHealthCheck();
    if (ok) {
      opencodeReadyLifecycle.notifyReady("id-command");
      return true;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/**
 * Execute the full id-change sequence (Tor NEWNYM + server restart).
 *
 * @param sendMessage   — callback to deliver user-facing messages (e.g. ctx.reply or bot.api.sendMessage).
 *                        Should return the message_id so progress messages can be auto‑deleted.
 * @param deleteMessage — optional callback to delete a previously sent message by its id.
 *                        When provided, all progress messages (except the final ✅) are deleted
 *                        3 s after a successful completion.
 */
export async function executeIdChange(
  sendMessage: (text: string) => Promise<number | undefined>,
  deleteMessage?: (messageId: number) => Promise<void>,
): Promise<void> {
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

  try {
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
    const canVerifyIP = oldIP !== null;
    const maxAttempts = canVerifyIP ? MAX_RETRIES : 1;
    let newIP = oldIP;
    let attempts = 0;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      attempts = attempt;
      const statusLines = await sendTorCommands(
        `AUTHENTICATE "${TOR_PASSWORD}"`,
        "SIGNAL NEWNYM",
      );

      if (!statusLines[0]?.startsWith("250")) {
        await track("⚠️ Ошибка авторизации в Tor");
        logger.error(`[ID] Tor auth failed: ${statusLines[0]}`);
        return;
      }
      if (!statusLines[1]?.startsWith("250")) {
        await track("⚠️ Ошибка смены личности Tor");
        return;
      }

      logger.info(`[ID] NEWNYM sent (attempt ${attempt}/${maxAttempts})`);
      await new Promise((r) => setTimeout(r, IDENTITY_CHANGE_WAIT_MS));

      newIP = await getCurrentIP();
      if (newIP && oldIP && newIP !== oldIP) break;
    }

    if (oldIP && newIP && newIP !== oldIP) {
      logger.info(`[ID] IP changed: ${oldIP} → ${newIP} (${attempts} attempts)`);
    } else if (oldIP) {
      logger.warn(`[ID] IP unchanged after ${attempts} attempts (was: ${oldIP}, now: ${newIP ?? "unknown"})`);
    } else {
      logger.info("[ID] NEWNYM sent (IP verification unavailable)");
    }

    // Step 3: Restart OpenCode server
    logger.info("[ID] Restarting OpenCode server...");
    opencodeReadyLifecycle.notifyUnavailable("id-command-restart");
    await killOldServer();
    const started = await startFreshServer();

    if (!started) {
      await track("⚠️ IP изменён, но сервер не запустился. Запусти вручную.");
      logger.error("[ID] Server failed to start after restart");
      return;
    }

    logger.info("[ID] Server restarted and healthy");
    if (newIP && newIP !== oldIP) {
      await sendMessage(`✅ Готово. IP: \`${oldIP}\` → \`${newIP}\``);
    } else {
      const displayIP = newIP ?? oldIP ?? "недоступен";
      await sendMessage(`✅ Сервер перезапущен. IP: \`${displayIP}\` (не изменился)`);
    }

    // On full success, delete all progress messages after a short delay.
    scheduleDeleteProgress();
  } catch (err) {
    logger.error("[ID] Error:", err);
    await sendMessage(t("id.error"));
  }
}

/**
 * Command handler for /id — change Tor identity + restart OpenCode server.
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
  );
}
