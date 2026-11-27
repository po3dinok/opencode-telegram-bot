import { exec } from "node:child_process";
import * as net from "node:net";

export const TOR_CONTROL_HOST = "127.0.0.1";
export const TOR_CONTROL_PORT = 9051;
export const TOR_PASSWORD = "opencode123";
export const IDENTITY_CHANGE_WAIT_MS = 10_000;
export const PROXY_URL = "http://127.0.0.1:8888";
const IP_CHECK_SERVICES = ["https://api.ipify.org?format=json", "https://ifconfig.me/ip", "https://icanhazip.com"];

export function sendTorCommands(...commands: string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const lines: string[] = [];
    let buffer = "";
    let replies = 0;
    const timeout = setTimeout(() => { socket.destroy(); reject(new Error("Tor control timeout")); }, 5000);
    const finish = () => { clearTimeout(timeout); socket.end(); resolve(lines); };
    socket.connect(TOR_CONTROL_PORT, TOR_CONTROL_HOST, () => socket.write(`${commands.join("\r\n")}\r\n`));
    socket.on("data", (data: Buffer) => {
      buffer += data.toString("utf8");
      while (buffer.includes("\r\n")) {
        const index = buffer.indexOf("\r\n");
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (!line.trim()) continue;
        lines.push(line);
        if (/^\d{3} /.test(line) && ++replies >= commands.length) finish();
      }
    });
    socket.on("end", () => clearTimeout(timeout));
    socket.on("error", (error) => { clearTimeout(timeout); reject(error); });
  });
}

export async function checkIPViaProxy(url: string): Promise<string | null> {
  const command = `try { $r=Invoke-WebRequest -Uri "${url}" -Proxy "${PROXY_URL}" -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop; Write-Output $r.Content } catch { exit 1 }`;
  return new Promise((resolve) => {
    exec(`powershell -NoProfile -NonInteractive -Command "${command.replace(/"/g, '\\"')}"`, { windowsHide: true, timeout: 15000 }, (_error, stdout) => {
      const text = (stdout ?? "").trim();
      try {
        const value = JSON.parse(text) as Record<string, unknown>;
        const ip = value.ip ?? value.query ?? value.origin;
        if (typeof ip === "string") return resolve(ip);
      } catch { /* raw response */ }
      resolve(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text) ? text : null);
    });
  });
}

export async function getCurrentIP(): Promise<string | null> {
  for (const service of IP_CHECK_SERVICES) {
    const ip = await checkIPViaProxy(service);
    if (ip) return ip;
  }
  return null;
}

export type IdentityRotationResult =
  | { status: "changed"; oldIp: string; newIp: string; attempts: number }
  | { status: "unchanged"; oldIp: string | null; newIp: string | null; attempts: number }
  | { status: "auth_failed" | "newnym_failed"; message: string | undefined };

export async function rotateIdentity(options?: { maxAttempts?: number; waitMs?: number }): Promise<IdentityRotationResult> {
  const oldIp = await getCurrentIP();
  const maxAttempts = oldIp ? options?.maxAttempts ?? 3 : 1;
  const waitMs = options?.waitMs ?? IDENTITY_CHANGE_WAIT_MS;
  let newIp = oldIp;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const lines = await sendTorCommands(`AUTHENTICATE "${TOR_PASSWORD}"`, "SIGNAL NEWNYM");
    if (!lines[0]?.startsWith("250")) return { status: "auth_failed", message: lines[0] };
    if (!lines[1]?.startsWith("250")) return { status: "newnym_failed", message: lines[1] };
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    newIp = await getCurrentIP();
    if (oldIp && newIp && oldIp !== newIp) return { status: "changed", oldIp, newIp, attempts: attempt };
  }
  return { status: "unchanged", oldIp, newIp, attempts: maxAttempts };
}
