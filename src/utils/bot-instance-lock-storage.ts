import fs from "node:fs/promises";
import path from "node:path";

export interface InstanceLockMetadata {
  pid: number;
  ownerId: string;
  startedAt: string;
  hostname: string;
}

export type LockDirectorySnapshot =
  | { kind: "missing" }
  | { kind: "empty"; modifiedAtMs: number }
  | { kind: "owned"; metadata: InstanceLockMetadata; entryPath: string }
  | { kind: "malformed"; entryPath: string; modifiedAtMs: number }
  | { kind: "multiple" };

export function isInstanceLockMetadata(value: unknown): value is InstanceLockMetadata {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.pid === "number" && Number.isInteger(candidate.pid) && candidate.pid > 0 &&
    typeof candidate.ownerId === "string" && candidate.ownerId.length > 0 &&
    typeof candidate.startedAt === "string" && typeof candidate.hostname === "string"
  );
}

export async function readMetadataFile(filePath: string): Promise<InstanceLockMetadata | null> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(filePath, "utf-8"));
    return isInstanceLockMetadata(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function inspectLockDirectory(lockDirectoryPath: string): Promise<LockDirectorySnapshot> {
  let entries: string[];
  try {
    entries = await fs.readdir(lockDirectoryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    throw error;
  }
  if (entries.length === 0) {
    return { kind: "empty", modifiedAtMs: (await fs.stat(lockDirectoryPath)).mtimeMs };
  }
  if (entries.length !== 1) return { kind: "multiple" };
  const entry = entries[0];
  if (!entry) return { kind: "multiple" };
  const entryPath = path.join(lockDirectoryPath, entry);
  const metadata = await readMetadataFile(entryPath);
  if (metadata && entry === `${metadata.ownerId}.json`) {
    return { kind: "owned", metadata, entryPath };
  }
  return { kind: "malformed", entryPath, modifiedAtMs: (await fs.stat(entryPath)).mtimeMs };
}

export async function writeOwnerMetadata(
  lockDirectoryPath: string,
  metadata: InstanceLockMetadata,
): Promise<string> {
  const ownerFilePath = path.join(lockDirectoryPath, `${metadata.ownerId}.json`);
  const handle = await fs.open(ownerFilePath, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(metadata, null, 2), "utf-8");
  } finally {
    await handle.close();
  }
  return ownerFilePath;
}

export async function releaseOwnerDirectory(
  lockDirectoryPath: string,
  ownerFilePath: string,
): Promise<boolean> {
  try {
    await fs.unlink(ownerFilePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  try {
    await fs.rmdir(lockDirectoryPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
  }
  return true;
}
