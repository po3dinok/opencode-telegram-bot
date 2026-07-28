import { exec } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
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

/**
 * Send one or more commands to Tor control port on a single TCP connection.
 * Returns all response status lines.
 */
function sendTorCommands(...commands: string[]): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const socket = new net.Socket();
    const responses: string[] = [];
    let buffer = "";
    let lineIdx = 0;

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
        responses.push(line);

        if (/^[0-9]{3} /.test(line)) {
          lineIdx++;
          if (lineIdx >= commands.length) {
            clearTimeout(timeout);
            socket.end();
            break;
          }
        }
      }
    });

    socket.on("end", () => {
      clearTimeout(timeout);
      resolve(responses);
    });

    socket.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

/** PowerShell script to check external IP through the HTTP proxy. */
const IP_CHECK_SCRIPT = [
  '$r = Invoke-WebRequest -Uri "https://api.ipify.org?format=json" -Proxy "http://127.0.0.1:8888" -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop',
  "Write-Output $r.Content",
].join("\n");

/**
 * Get current external IP through the HTTP proxy (Tor HTTPTunnelPort).
 */
async function getCurrentIP(): Promise<string | null> {
  const tmpFile = os.tmpdir() + `\\opencode-check-ip-${Date.now()}.ps1`;
  try {
    fs.writeFileSync(tmpFile, IP_CHECK_SCRIPT, "utf-8");

    const stdout = await new Promise<string>((resolve) => {
      exec(
        `powershell -NoProfile -NonInteractive -File "${tmpFile}"`,
        { windowsHide: true, timeout: 15000 },
        (_err, stdout) => {
          resolve(stdout ?? "");
        },
      );
    });

    const trimmed = stdout.trim();
    if (!trimmed) return null;

    const parsed = JSON.parse(trimmed) as { ip?: string };
    return parsed.ip ?? null;
  } catch {
    return null;
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup errors
    }
  }
}

/** Health check OpenCode server via HTTP GET. */
function serverHealthCheck(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(`http://127.0.0.1:${OC_PORT}/api/health`, { timeout: 3000 }, (res) => {
      resolve(res.statusCode !== undefined);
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

  const pid = await findServerPid(target.port);
  if (pid) {
    logger.info(`[ID] Killing server process ${pid}...`);
    await killServerProcess(pid);
    // Wait for port to be released
    await new Promise((r) => setTimeout(r, 1500));
  } else {
    logger.info("[ID] No existing server process found");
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
 * @param sendMessage — callback to deliver user-facing messages (e.g. ctx.reply or bot.api.sendMessage)
 */
export async function executeIdChange(
  sendMessage: (text: string) => Promise<unknown>,
): Promise<void> {
  try {
    await sendMessage("🔄 Меняю IP и перезапускаю сервер...");

    // Step 1: Get current IP
    const oldIP = await getCurrentIP();
    if (oldIP) {
      logger.info(`[ID] Current IP: ${oldIP}`);
    }

    // Step 2: Change Tor identity
    let newIP = oldIP;
    let attempts = 0;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      attempts = attempt;
      const responses = await sendTorCommands(
        `AUTHENTICATE "${TOR_PASSWORD}"`,
        "SIGNAL NEWNYM",
      );

      if (!responses[0]?.startsWith("250")) {
        await sendMessage("⚠️ Ошибка авторизации в Tor");
        logger.error(`[ID] Tor auth failed: ${responses[0]}`);
        return;
      }
      if (!responses[1]?.startsWith("250")) {
        await sendMessage("⚠️ Ошибка смены личности Tor");
        return;
      }

      logger.info(`[ID] NEWNYM sent (attempt ${attempt}/${MAX_RETRIES})`);
      await new Promise((r) => setTimeout(r, IDENTITY_CHANGE_WAIT_MS));

      newIP = await getCurrentIP();
      if (newIP && newIP !== oldIP) break;
    }

    if (newIP && oldIP && newIP !== oldIP) {
      logger.info(`[ID] IP changed: ${oldIP} → ${newIP} (${attempts} attempts)`);
    } else {
      logger.warn(`[ID] IP unchanged after ${attempts} attempts`);
    }

    // Step 3: Restart OpenCode server
    logger.info("[ID] Restarting OpenCode server...");
    opencodeReadyLifecycle.notifyUnavailable("id-command-restart");
    await killOldServer();
    const started = await startFreshServer();

    if (!started) {
      await sendMessage("⚠️ IP изменён, но сервер не запустился. Запусти вручную.");
      logger.error("[ID] Server failed to start after restart");
      return;
    }

    logger.info("[ID] Server restarted and healthy");
    if (newIP && oldIP && newIP !== oldIP) {
      await sendMessage(`✅ Готово. IP: \`${oldIP}\` → \`${newIP}\``);
    } else {
      await sendMessage("✅ Сервер перезапущен.");
    }
  } catch (err) {
    logger.error("[ID] Error:", err);
    await sendMessage(t("id.error"));
  }
}

/**
 * Command handler for /id — change Tor identity + restart OpenCode server.
 */
export async function idCommand(ctx: CommandContext<Context>): Promise<void> {
  await executeIdChange((text) => ctx.reply(text));
}
