import fs from "node:fs/promises";
import { logger } from "./logger.js";

export interface ExistingFileLockOwner {
  ownerPid?: number;
}

async function unlinkIgnoringMissing(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function checkFileLockOwner(
  lockFilePath: string | null,
  isPidAlive: (pid: number) => boolean,
  label: string,
): Promise<ExistingFileLockOwner | null> {
  if (!lockFilePath) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(lockFilePath, "utf-8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    logger.error(`[InstanceLock] ${label} lock is unreadable; refusing startup during migration`);
    return {};
  }

  const pid =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>).pid
      : undefined;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    logger.error(`[InstanceLock] ${label} lock has invalid metadata; refusing startup`);
    return {};
  }
  if (isPidAlive(pid)) return { ownerPid: pid };

  await unlinkIgnoringMissing(lockFilePath);
  logger.warn(`[InstanceLock] Removed stale ${label.toLowerCase()} lock from dead PID ${pid}`);
  return null;
}

export async function checkPreviousCanonicalFile(
  lockDirectoryPath: string,
  isPidAlive: (pid: number) => boolean,
): Promise<ExistingFileLockOwner | null> {
  try {
    if ((await fs.stat(lockDirectoryPath)).isDirectory()) return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return checkFileLockOwner(lockDirectoryPath, isPidAlive, "Previous canonical");
}
