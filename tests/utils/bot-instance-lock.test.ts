import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireInstanceLock } from "../../src/utils/bot-instance-lock.js";

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFileSync: vi.fn(),
}));

const temporaryDirectories: string[] = [];
async function createPaths(): Promise<{ lockDirectoryPath: string; legacyLockFilePath: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-lock-"));
  temporaryDirectories.push(directory);
  return {
    lockDirectoryPath: path.join(directory, "bot-instance.lock"),
    legacyLockFilePath: path.join(directory, "legacy.lock"),
  };
}

async function writeOwner(lockDirectoryPath: string, ownerId: string, pid = process.pid): Promise<string> {
  await mkdir(lockDirectoryPath, { recursive: true });
  const ownerFilePath = path.join(lockDirectoryPath, `${ownerId}.json`);
  await writeFile(ownerFilePath, JSON.stringify({ pid, ownerId, startedAt: "2026-08-14T00:00:00.000Z", hostname: "test-host" }));
  return ownerFilePath;
}

describe("utils/bot-instance-lock", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.mocked(execFileSync).mockReset();
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("allows exactly one owner during concurrent acquisition", async () => {
    const { lockDirectoryPath } = await createPaths();
    const results = await Promise.all([
      acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null }),
      acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null }),
    ]);
    expect(results.filter((result) => result.status === "acquired")).toHaveLength(1);
    expect(results.filter((result) => result.status === "duplicate")).toHaveLength(1);
    const acquired = results.find((result) => result.status === "acquired");
    if (acquired?.status === "acquired") await acquired.release();
  });

  it("reclaims a directory lock owned by a dead process", async () => {
    const { lockDirectoryPath } = await createPaths();
    await writeOwner(lockDirectoryPath, "stale-owner", 12345);
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null, isPidAlive: () => false });
    expect(result.status).toBe("acquired");
    if (result.status === "acquired") await result.release();
  });

  it.skipIf(process.platform !== "win32")("reclaims dead Windows owner after EPERM probe", async () => {
    const { lockDirectoryPath } = await createPaths();
    await writeOwner(lockDirectoryPath, "stale-owner", 12345);
    vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); });
    vi.mocked(execFileSync).mockReturnValue("False\r\n");
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null });
    expect(result.status).toBe("acquired");
    if (result.status === "acquired") await result.release();
  });

  it("preserves a fresh malformed owner file", async () => {
    const { lockDirectoryPath } = await createPaths();
    await mkdir(lockDirectoryPath);
    const malformedFilePath = path.join(lockDirectoryPath, "partial.json");
    await writeFile(malformedFilePath, "");
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null });
    expect(result.status).toBe("duplicate");
    expect(await readFile(malformedFilePath, "utf8")).toBe("");
  });

  it("reclaims an expired malformed owner file", async () => {
    const { lockDirectoryPath } = await createPaths();
    await mkdir(lockDirectoryPath);
    const malformedFilePath = path.join(lockDirectoryPath, "partial.json");
    await writeFile(malformedFilePath, "");
    const oldTimestamp = new Date(Date.now() - 60_000);
    await utimes(malformedFilePath, oldTimestamp, oldTimestamp);
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null, malformedLockGraceMs: 30_000 });
    expect(result.status).toBe("acquired");
    if (result.status === "acquired") await result.release();
  });

  it("does not remove a replacement owner during release", async () => {
    const { lockDirectoryPath } = await createPaths();
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null });
    expect(result.status).toBe("acquired");
    if (result.status !== "acquired") return;
    await rm(lockDirectoryPath, { recursive: true });
    await writeOwner(lockDirectoryPath, "replacement-owner");
    await result.release();
    expect(await readdir(lockDirectoryPath)).toEqual(["replacement-owner.json"]);
  });
});
