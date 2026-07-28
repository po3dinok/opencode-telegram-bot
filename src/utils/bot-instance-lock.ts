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

/**
 * Check for a duplicate instance BEFORE the bot starts polling.
 *
 * Returns `true` if a live duplicate with the same token was detected
 * and the current process should exit immediately.
 */
export async function detectDuplicateInstance(token: string): Promise<boolean> {
  const existing = await readLock();
  if (!existing) return false;

  // Stale lock from a dead process — clean it
  if (!isPidAlive(existing.pid)) {
    logger.warn(`[InstanceLock] Removing stale lock from dead PID ${existing.pid}`);
    await removeLock();
    return false;
  }

  // Same PID as us — race condition or our own lock from a restart
  if (existing.pid === process.pid) return false;

  const tokenHash = hashToken(token);

  // Same token + alive = duplicate instance
  if (existing.tokenHash === tokenHash) {
    logger.error(
      `[InstanceLock] Duplicate instance detected: PID ${existing.pid} is already running with this bot token. Exiting.`,
    );
    return true;
  }

  // Different token — warn but let through (they share a Node process tree)
  logger.warn(
    `[InstanceLock] Another bot instance (PID ${existing.pid}) is running with a different token. Possible getUpdates conflict.`,
  );
  return false;
}

/**
 * Write a lock file for the current instance.
 * Call AFTER detectDuplicateInstance() returns false.
 */
export async function writeInstanceLock(token: string): Promise<void> {
  const lock: InstanceLock = {
    pid: process.pid,
    tokenHash: hashToken(token),
    startedAt: new Date().toISOString(),
    hostname: os.hostname(),
  };
  await fs.writeFile(lockFilePath(), JSON.stringify(lock, null, 2), "utf-8");
  logger.debug(`[InstanceLock] Lock written (PID ${process.pid})`);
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