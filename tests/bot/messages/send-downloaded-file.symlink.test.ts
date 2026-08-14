import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProject,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

import { sendDownloadedFile } from "../../../src/bot/messages/send-downloaded-file.js";

describe("sendDownloadedFile project-root symlink containment", () => {
  let projectRoot: string;
  let externalRoot: string;

  async function createDirectoryLink(target: string, linkPath: string): Promise<void> {
    const linkType = process.platform === "win32" ? "junction" : "dir";
    await fs.symlink(target, linkPath, linkType);
  }

  beforeEach(async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "ls-download-project-"));
    externalRoot = await mkdtemp(path.join(os.tmpdir(), "ls-download-external-"));
    mocked.getCurrentProject.mockReturnValue({
      id: "project-1",
      name: "project",
      worktree: projectRoot,
    });
  });

  afterEach(async () => {
    mocked.getCurrentProject.mockReset();
    await rm(projectRoot, { recursive: true, force: true });
    await rm(externalRoot, { recursive: true, force: true });
  });

  it("rejects an external symlink file before reading it", async () => {
    const externalTarget = path.join(externalRoot, "external-target");
    const externalLink = path.join(projectRoot, "external-link");
    await fs.mkdir(externalTarget);
    await fs.writeFile(path.join(externalTarget, "secret.txt"), "secret");
    await createDirectoryLink(externalTarget, externalLink);

    const ctx = {
      from: { id: 42 },
      reply: vi.fn().mockResolvedValue(undefined),
      replyWithDocument: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    const result = await sendDownloadedFile(ctx, path.join(externalLink, "secret.txt"), {
      announce: false,
    });

    expect(result).toBe(false);
    expect(ctx.replyWithDocument).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(`❌ ${t("ls.access_denied")}`);
  });

  it("downloads an internal symlink file", async () => {
    const internalTarget = path.join(projectRoot, "internal-target");
    const internalLink = path.join(projectRoot, "internal-link");
    await fs.mkdir(internalTarget);
    await fs.writeFile(path.join(internalTarget, "readme.txt"), "internal");
    await createDirectoryLink(internalTarget, internalLink);

    const ctx = {
      from: { id: 42 },
      reply: vi.fn().mockResolvedValue(undefined),
      replyWithDocument: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context;

    const result = await sendDownloadedFile(ctx, path.join(internalLink, "readme.txt"), {
      announce: false,
    });

    expect(result).toBe(true);
    expect(ctx.replyWithDocument).toHaveBeenCalledOnce();
    const [document] = vi.mocked(ctx.replyWithDocument).mock.calls[0] ?? [];
    expect(document).toBeDefined();
  });
});
