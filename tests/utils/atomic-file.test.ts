import path from "node:path";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { atomicWriteFile, recoverAtomicFile } from "../../src/utils/atomic-file.js";

describe("utils/atomic-file", () => {
  it("preserves the existing file and cleans the temp file when rename fails", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-atomic-file-"));
    const filePath = path.join(directory, "settings.json");
    await writeFile(filePath, '{"old":true}');

    await expect(
      atomicWriteFile(filePath, '{"new":true}', {
        rename: async () => {
          throw new Error("injected rename failure");
        },
      }),
    ).rejects.toThrow("injected rename failure");

    expect(await readFile(filePath, "utf-8")).toBe('{"old":true}');
    expect(await readdir(directory)).toEqual(["settings.json"]);

    await rm(directory, { recursive: true, force: true });
  });

  it("recovers the stable backup after interruption between live removal and replacement", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-atomic-file-"));
    const filePath = path.join(directory, "settings.json");
    const backupPath = `${filePath}.bak`;
    await writeFile(filePath, '{"old":true}');
    let renameCalls = 0;

    await expect(
      atomicWriteFile(filePath, '{"new":true}', {
        platform: "win32",
        rename: async () => {
          renameCalls += 1;
          if (renameCalls === 1) {
            const error = new Error("destination exists");
            Object.assign(error, { code: "EPERM" });
            throw error;
          }

          throw new Error("simulated process interruption");
        },
      }),
    ).rejects.toThrow("Atomic file replacement and rollback both failed");

    await expect(readFile(filePath, "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(backupPath, "utf-8")).toBe('{"old":true}');

    await recoverAtomicFile(filePath);

    expect(await readFile(filePath, "utf-8")).toBe('{"old":true}');
    await rm(directory, { recursive: true, force: true });
  });

  it("does not overwrite a valid live file during backup recovery", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-atomic-file-"));
    const filePath = path.join(directory, "settings.json");
    await writeFile(filePath, '{"new":true}');
    await writeFile(`${filePath}.bak`, '{"old":true}');

    await recoverAtomicFile(filePath);

    expect(await readFile(filePath, "utf-8")).toBe('{"new":true}');
    await rm(directory, { recursive: true, force: true });
  });

  it("uses owner-only modes for new settings directories and files on POSIX", async () => {
    if (process.platform === "win32") {
      return;
    }

    const directory = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-atomic-file-"));
    const filePath = path.join(directory, "nested", "settings.json");

    await atomicWriteFile(filePath, '{"settings":true}');

    expect((await stat(path.dirname(filePath))).mode & 0o777).toBe(0o700);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    await rm(directory, { recursive: true, force: true });
  });
});
