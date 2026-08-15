import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acquireInstanceLock } from "../../src/utils/bot-instance-lock.js";

const temporaryDirectories: string[] = [];

async function createPaths(): Promise<{ lockDirectoryPath: string; legacyLockFilePath: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-lock-"));
  temporaryDirectories.push(directory);
  return {
    lockDirectoryPath: path.join(directory, "bot-instance.lock"),
    legacyLockFilePath: path.join(directory, "legacy.lock"),
  };
}

async function writeOwner(
  lockDirectoryPath: string,
  ownerId: string,
  pid = process.pid,
): Promise<string> {
  await mkdir(lockDirectoryPath, { recursive: true });
  const ownerFilePath = path.join(lockDirectoryPath, `${ownerId}.json`);
  await writeFile(
    ownerFilePath,
    JSON.stringify({
      pid,
      ownerId,
      startedAt: "2026-08-14T00:00:00.000Z",
      hostname: "test-host",
    }),
  );
  return ownerFilePath;
}

describe("utils/bot-instance-lock", () => {
  afterEach(async () => {
    await Promise.all(
      temporaryDirectories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  it("allows exactly one owner when two instances acquire concurrently", async () => {
    const { lockDirectoryPath } = await createPaths();
    const options = { lockDirectoryPath, legacyLockFilePath: null };

    const results = await Promise.all([acquireInstanceLock(options), acquireInstanceLock(options)]);

    expect(results.filter((result) => result.status === "acquired")).toHaveLength(1);
    expect(results.filter((result) => result.status === "duplicate")).toHaveLength(1);

    const acquired = results.find((result) => result.status === "acquired");
    if (acquired?.status === "acquired") await acquired.release();
  });

  it("does not remove a replacement owner directory during release", async () => {
    const { lockDirectoryPath } = await createPaths();
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null });
    expect(result.status).toBe("acquired");
    if (result.status !== "acquired") return;

    await rm(lockDirectoryPath, { recursive: true });
    await writeOwner(lockDirectoryPath, "replacement-owner");

    await result.release();

    expect(await readdir(lockDirectoryPath)).toEqual(["replacement-owner.json"]);
  });

  it("shares one in-flight release across repeated shutdown calls", async () => {
    const { lockDirectoryPath } = await createPaths();
    const result = await acquireInstanceLock({ lockDirectoryPath, legacyLockFilePath: null });
    expect(result.status).toBe("acquired");
    if (result.status !== "acquired") return;

    const firstRelease = result.release();
    const secondRelease = result.release();

    expect(secondRelease).toBe(firstRelease);
    await firstRelease;
    await expect(readdir(lockDirectoryPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reclaims a valid directory lock owned by a dead process", async () => {
    const { lockDirectoryPath } = await createPaths();
    await writeOwner(lockDirectoryPath, "stale-owner", 12345);

    const result = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath: null,
      isPidAlive: () => false,
    });

    expect(result.status).toBe("acquired");
    if (result.status === "acquired") await result.release();
  });

  it("preserves a fresh malformed owner file instead of deleting a possible writer", async () => {
    const { lockDirectoryPath } = await createPaths();
    await mkdir(lockDirectoryPath);
    const malformedFilePath = path.join(lockDirectoryPath, "partial.json");
    await writeFile(malformedFilePath, "");

    const result = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath: null,
      malformedLockGraceMs: 30_000,
    });

    expect(result.status).toBe("duplicate");
    expect(await readFile(malformedFilePath, "utf-8")).toBe("");
  });

  it("reclaims an expired malformed owner file", async () => {
    const { lockDirectoryPath } = await createPaths();
    await mkdir(lockDirectoryPath);
    const malformedFilePath = path.join(lockDirectoryPath, "partial.json");
    await writeFile(malformedFilePath, "");
    const oldTimestamp = new Date(Date.now() - 60_000);
    await utimes(malformedFilePath, oldTimestamp, oldTimestamp);

    const result = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath: null,
      malformedLockGraceMs: 30_000,
    });

    expect(result.status).toBe("acquired");
    if (result.status === "acquired") await result.release();
  });

  it("blocks on a live legacy owner and reclaims it after the owner dies", async () => {
    const { lockDirectoryPath, legacyLockFilePath } = await createPaths();
    await writeFile(legacyLockFilePath, JSON.stringify({ pid: 12345 }));

    const liveResult = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath,
      isPidAlive: () => true,
    });
    expect(liveResult).toEqual({ status: "duplicate", ownerPid: 12345 });

    const staleResult = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath,
      isPidAlive: () => false,
    });
    expect(staleResult.status).toBe("acquired");
    if (staleResult.status === "acquired") await staleResult.release();
  });

  it("migrates the previous canonical file lock to the directory protocol", async () => {
    const { lockDirectoryPath } = await createPaths();
    await writeFile(lockDirectoryPath, JSON.stringify({ pid: 12345 }));

    const liveResult = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath: null,
      isPidAlive: () => true,
    });
    expect(liveResult).toEqual({ status: "duplicate", ownerPid: 12345 });

    const staleResult = await acquireInstanceLock({
      lockDirectoryPath,
      legacyLockFilePath: null,
      isPidAlive: () => false,
    });
    expect(staleResult.status).toBe("acquired");
    if (staleResult.status === "acquired") await staleResult.release();
  });
});
