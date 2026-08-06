import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { logger } from "../utils/logger.js";

interface InstanceLock {
  pid: number;
  tokenHash: string;
  startedAt: string;
  hostname: string;
}

/**
 * Quick non-crypto hash of the bot token — enough to detect same-token
 * duplicates without storing the actual token on disk.
 */
function hashToken(token: string): string {
  let hash = 0;
  for (let i = 0; i < token.length; i++) {
    hash = ((hash << 5) - hash + token.charCodeAt(i)) | 0;
  }
  return hash.toString(36);
}

function lockFilePath(): string {
  return path.join(process.cwd(), ".bot-instance.lock");
}

async function readLock(): Promise<InstanceLock | null> {
  try {
    const raw = await fs.readFile(lockFilePath(), "utf-8");
    return JSON.parse(raw) as InstanceLock;
  } catch {
    return null;
  }
}

async function removeLock(): Promise<void> {
  try {
    await fs.unlink(lockFilePath());
  } catch {
    // race on exit — ignore
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type AcquireLockResult = "acquired" | "duplicate" | "conflict";

/**
 * Atomically acquire the instance lock.
 *
 * Uses `fs.open(path, "wx")` (exclusive create) so that only ONE process can
 * win the lock. This closes the TOCTOU race of the old detect-then-write pair:
 * two processes starting simultaneously (VBS Startup + WatchdogSupervisor)
 * could both read "no lock" before either wrote, then both start polling and
 * one hits Telegram 409 Conflict.
 *
 * Returns:
 * - "acquired"  — this process owns the lock and may start polling.
 * - "duplicate" — a live process with the same bot token holds the lock;
 *                 the caller must exit.
 * - "conflict"  — a live process with a DIFFERENT token holds the lock;
 *                 caller decides (warned loudly).
 */
export async function acquireInstanceLock(token: string): Promise<AcquireLockResult> {
  const lock: InstanceLock = {
    pid: process.pid,
    tokenHash: hashToken(token),
    startedAt: new Date().toISOString(),
    hostname: os.hostname(),
  };
  const content = JSON.stringify(lock, null, 2);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Exclusive create — only one process can win this call.
      const handle = await fs.open(lockFilePath(), "wx");
      try {
        await handle.writeFile(content, "utf-8");
      } finally {
        await handle.close();
      }
      logger.debug(`[InstanceLock] Lock acquired (PID ${process.pid})`);
      return "acquired";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    // Lock file exists — give the winner a moment to finish writing, then
    // decide who owns it.
    await sleep(150);
    const existing = await readLock();

    if (!existing) {
      logger.warn("[InstanceLock] Lock file exists but is unreadable/empty — removing and retrying");
      await removeLock();
      continue;
    }

    // Stale lock from a dead process — clean it and retry acquisition
    if (!isPidAlive(existing.pid)) {
      logger.warn(`[InstanceLock] Removing stale lock from dead PID ${existing.pid}`);
      await removeLock();
      continue;
    }

    // Same PID as us — our own lock (restart within same process)
    if (existing.pid === process.pid) {
      return "acquired";
    }

    if (existing.tokenHash === hashToken(token)) {
      logger.error(
        `[InstanceLock] Duplicate instance detected: PID ${existing.pid} is already running with this bot token. Exiting.`,
      );
      return "duplicate";
    }

    // Different token — warn but let through (they share a Node process tree)
    logger.warn(
      `[InstanceLock] Another bot instance (PID ${existing.pid}) is running with a different token. Possible getUpdates conflict.`,
    );
    return "conflict";
  }

  logger.error("[InstanceLock] Could not acquire instance lock after 3 attempts");
  return "duplicate";
}

/**
 * Remove the lock file. Call during shutdown.
 */
export async function removeInstanceLock(): Promise<void> {
  await removeLock();
  logger.debug("[InstanceLock] Lock removed");
}

/**
 * Returns true if the error is a Telegram 409 Conflict
 * (duplicate getUpdates connection).
 */
export function isTelegramConflictError(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    // grammY GrammyError / HttpError shape
    const err = error as Record<string, unknown>;
    if (err.error_code === 409) return true;
    if (err.status === 409) return true;
    if (typeof err.message === "string" && err.message.includes("409")) return true;
    if (typeof err.description === "string" && err.description.includes("409")) return true;
  }
  return false;
}