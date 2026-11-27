import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getInstanceLockFilePath } from "../runtime/paths.js";
import { checkFileLockOwner, checkPreviousCanonicalFile } from "./bot-instance-lock-migration.js";
import {
  inspectLockDirectory,
  readMetadataFile,
  releaseOwnerDirectory,
  writeOwnerMetadata,
  type InstanceLockMetadata,
  type LockDirectorySnapshot,
} from "./bot-instance-lock-storage.js";
import { logger } from "./logger.js";

export interface InstanceLockOptions {
  lockDirectoryPath?: string;
  legacyLockFilePath?: string | null;
  malformedLockGraceMs?: number;
  isPidAlive?: (pid: number) => boolean;
}

export type AcquireLockResult =
  | { status: "acquired"; ownerId: string; release: () => Promise<void> }
  | { status: "duplicate"; ownerPid?: number };

const DEFAULT_MALFORMED_LOCK_GRACE_MS = 30_000;
const MAX_ACQUIRE_ATTEMPTS = 4;
const WRITER_GRACE_MS = 150;

function defaultLegacyLockFilePath(): string { return path.join(process.cwd(), ".bot-instance.lock"); }

function defaultIsPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (
      process.platform === "win32" && error instanceof Error && "code" in error && error.code === "EPERM"
    ) {
      try {
        const output = execFileSync("powershell.exe", [
          "-NoProfile", "-NonInteractive", "-Command",
          `$ErrorActionPreference='Stop'; [bool](Get-Process | Where-Object Id -eq ${pid})`,
        ], { encoding: "utf8", windowsHide: true, timeout: 5000 });
        return output.trim() === "True";
      } catch (probeError) {
        logger.warn(`[InstanceLock] Could not confirm whether PID ${pid} exists`, probeError);
        return true;
      }
    }
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function unlinkIgnoringMissing(filePath: string): Promise<void> {
  try { await fs.unlink(filePath); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function removeDirectoryIfEmpty(directoryPath: string): Promise<void> {
  try { await fs.rmdir(directoryPath); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
  }
}

async function reclaimOwnedDirectory(
  lockDirectoryPath: string,
  snapshot: Extract<LockDirectorySnapshot, { kind: "owned" }>,
  isPidAlive: (pid: number) => boolean,
): Promise<"retry" | Extract<AcquireLockResult, { status: "duplicate" }>> {
  if (isPidAlive(snapshot.metadata.pid)) return { status: "duplicate", ownerPid: snapshot.metadata.pid };
  const reclaimPath = path.join(lockDirectoryPath, `.reclaim-${snapshot.metadata.ownerId}-${randomUUID()}.json`);
  try { await fs.rename(snapshot.entryPath, reclaimPath); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "retry";
    throw error;
  }
  const claimedMetadata = await readMetadataFile(reclaimPath);
  if (claimedMetadata && isPidAlive(claimedMetadata.pid)) {
    await fs.rename(reclaimPath, snapshot.entryPath).catch(() => undefined);
    return { status: "duplicate", ownerPid: claimedMetadata.pid };
  }
  await unlinkIgnoringMissing(reclaimPath);
  await removeDirectoryIfEmpty(lockDirectoryPath);
  logger.warn(`[InstanceLock] Reclaimed stale lock from dead PID ${snapshot.metadata.pid}`);
  return "retry";
}

async function reclaimMalformedDirectory(
  lockDirectoryPath: string,
  snapshot: Extract<LockDirectorySnapshot, { kind: "empty" | "malformed" }>,
  malformedLockGraceMs: number,
  isPidAlive: (pid: number) => boolean,
): Promise<"retry" | Extract<AcquireLockResult, { status: "duplicate" }>> {
  if (Date.now() - snapshot.modifiedAtMs < malformedLockGraceMs) {
    logger.warn("[InstanceLock] Lock is fresh but incomplete; refusing duplicate startup");
    return { status: "duplicate" };
  }
  if (snapshot.kind === "empty") { await removeDirectoryIfEmpty(lockDirectoryPath); return "retry"; }
  const reclaimPath = path.join(lockDirectoryPath, `.reclaim-invalid-${randomUUID()}.json`);
  try { await fs.rename(snapshot.entryPath, reclaimPath); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "retry";
    throw error;
  }
  await sleep(WRITER_GRACE_MS);
  const metadata = await readMetadataFile(reclaimPath);
  if (metadata && isPidAlive(metadata.pid)) {
    const ownerPath = path.join(lockDirectoryPath, `${metadata.ownerId}.json`);
    await fs.rename(reclaimPath, ownerPath).catch(() => undefined);
    return { status: "duplicate", ownerPid: metadata.pid };
  }
  await unlinkIgnoringMissing(reclaimPath);
  await removeDirectoryIfEmpty(lockDirectoryPath);
  logger.warn("[InstanceLock] Reclaimed an expired malformed lock");
  return "retry";
}

async function inspectExistingDirectory(
  lockDirectoryPath: string,
  malformedLockGraceMs: number,
  isPidAlive: (pid: number) => boolean,
): Promise<"retry" | Extract<AcquireLockResult, { status: "duplicate" }>> {
  const snapshot = await inspectLockDirectory(lockDirectoryPath);
  if (snapshot.kind === "missing") return "retry";
  if (snapshot.kind === "multiple") return { status: "duplicate" };
  if (snapshot.kind === "owned") return reclaimOwnedDirectory(lockDirectoryPath, snapshot, isPidAlive);
  return reclaimMalformedDirectory(lockDirectoryPath, snapshot, malformedLockGraceMs, isPidAlive);
}

export async function acquireInstanceLock(options: InstanceLockOptions = {}): Promise<AcquireLockResult> {
  const lockDirectoryPath = options.lockDirectoryPath ?? getInstanceLockFilePath();
  const legacyLockFilePath = options.legacyLockFilePath === undefined
    ? defaultLegacyLockFilePath() : options.legacyLockFilePath;
  const isPidAlive = options.isPidAlive ?? defaultIsPidAlive;
  const malformedLockGraceMs = options.malformedLockGraceMs ?? DEFAULT_MALFORMED_LOCK_GRACE_MS;
  const legacyOwner = await checkFileLockOwner(legacyLockFilePath, isPidAlive, "Legacy");
  if (legacyOwner) return { status: "duplicate", ...legacyOwner };
  const previousCanonicalOwner = await checkPreviousCanonicalFile(lockDirectoryPath, isPidAlive);
  if (previousCanonicalOwner) return { status: "duplicate", ...previousCanonicalOwner };
  await fs.mkdir(path.dirname(lockDirectoryPath), { recursive: true });
  const ownerId = randomUUID();
  const metadata: InstanceLockMetadata = {
    pid: process.pid, ownerId, startedAt: new Date().toISOString(), hostname: os.hostname(),
  };
  for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt += 1) {
    try {
      await fs.mkdir(lockDirectoryPath, { mode: 0o700 });
      let ownerFilePath: string;
      try { ownerFilePath = await writeOwnerMetadata(lockDirectoryPath, metadata); } catch (error) {
        await removeDirectoryIfEmpty(lockDirectoryPath); throw error;
      }
      let releasePromise: Promise<void> | null = null;
      return {
        status: "acquired", ownerId,
        release: () => {
          releasePromise ??= releaseOwnerDirectory(lockDirectoryPath, ownerFilePath).then(() => undefined);
          return releasePromise;
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    await sleep(WRITER_GRACE_MS);
    const existing = await inspectExistingDirectory(lockDirectoryPath, malformedLockGraceMs, isPidAlive);
    if (existing !== "retry") return existing;
  }
  return { status: "duplicate" };
}
