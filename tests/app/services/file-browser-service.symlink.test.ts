import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProject,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  __resetBrowserRootsForTests,
  getFileDetails,
  pathToDisplayPath,
  scanLsDirectory,
} from "../../../src/app/services/file-browser-service.js";

describe("file-browser project-root symlink containment", () => {
  let projectRoot: string;
  let configuredProjectRoot: string;
  let externalRoot: string;

  async function createDirectoryLink(target: string, linkPath: string): Promise<void> {
    const linkType = process.platform === "win32" ? "junction" : "dir";
    await fs.symlink(target, linkPath, linkType);
  }

  beforeEach(async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "ls-project-"));
    configuredProjectRoot = path.join(os.tmpdir(), `ls-project-link-${path.basename(projectRoot)}`);
    externalRoot = await mkdtemp(path.join(os.tmpdir(), "ls-external-"));
    mocked.getCurrentProject.mockReturnValue({
      id: "project-1",
      name: "project",
      worktree: projectRoot,
    });
  });

  afterEach(async () => {
    mocked.getCurrentProject.mockReset();
    __resetBrowserRootsForTests();
    await rm(configuredProjectRoot, { recursive: true, force: true });
    await rm(projectRoot, { recursive: true, force: true });
    await rm(externalRoot, { recursive: true, force: true });
  });

  it("rejects external symlink directories and keeps internal symlink directories usable", async () => {
    const internalTarget = path.join(projectRoot, "internal-target");
    const externalTarget = path.join(externalRoot, "external-target");
    await fs.mkdir(internalTarget);
    await fs.mkdir(externalTarget);
    await createDirectoryLink(internalTarget, path.join(projectRoot, "internal-link"));
    await createDirectoryLink(externalTarget, path.join(projectRoot, "external-link"));

    const rootResult = await scanLsDirectory(projectRoot);
    expect("error" in rootResult).toBe(false);
    if ("error" in rootResult) return;

    expect(rootResult.entries.map((entry) => entry.name)).toEqual([
      "internal-link",
      "internal-target",
    ]);
    expect(rootResult.entries[0]?.fullPath).toBe(await fs.realpath(internalTarget));

    const externalResult = await scanLsDirectory(path.join(projectRoot, "external-link"));
    expect(externalResult).toEqual({ error: t("ls.access_denied") });
  });

  it("keeps nested internal symlink directories usable", async () => {
    const internalTarget = path.join(projectRoot, "internal-target");
    const nestedDirectory = path.join(projectRoot, "nested");
    const nestedLink = path.join(nestedDirectory, "internal-link");
    await fs.mkdir(internalTarget);
    await fs.mkdir(nestedDirectory);
    await createDirectoryLink(internalTarget, nestedLink);

    const result = await scanLsDirectory(nestedDirectory);

    expect(result).toEqual({
      entries: [
        { name: "internal-link", fullPath: await fs.realpath(internalTarget), type: "directory" },
      ],
      totalCount: 1,
      currentPath: await fs.realpath(nestedDirectory),
      displayPath: pathToDisplayPath(await fs.realpath(nestedDirectory)),
      hasParent: true,
      page: 0,
    });
  });

  it("lists entries when the configured project root is a symlink", async () => {
    const visibleDirectory = path.join(projectRoot, "visible");
    await fs.mkdir(visibleDirectory);
    await createDirectoryLink(projectRoot, configuredProjectRoot);
    mocked.getCurrentProject.mockReturnValue({
      id: "project-1",
      name: "project",
      worktree: configuredProjectRoot,
    });

    const result = await scanLsDirectory(configuredProjectRoot);

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.entries).toEqual([
      { name: "visible", fullPath: await fs.realpath(visibleDirectory), type: "directory" },
    ]);
  });

  it("keeps in-project directory names beginning with '..' usable", async () => {
    const directoryName = "..legitimate";
    await fs.mkdir(path.join(projectRoot, directoryName));

    const result = await scanLsDirectory(projectRoot);

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.entries).toEqual([
      {
        name: directoryName,
        fullPath: await fs.realpath(path.join(projectRoot, directoryName)),
        type: "directory",
      },
    ]);
  });

  it("rejects external symlink files and returns canonical paths for internal symlink files", async () => {
    const internalTarget = path.join(projectRoot, "internal-target");
    const externalTarget = path.join(externalRoot, "external-target");
    await fs.mkdir(internalTarget);
    await fs.mkdir(externalTarget);
    await fs.writeFile(path.join(internalTarget, "internal.txt"), "internal");
    await fs.writeFile(path.join(externalTarget, "external.txt"), "external");
    const internalLink = path.join(projectRoot, "internal-link");
    const externalLink = path.join(projectRoot, "external-link");
    await createDirectoryLink(internalTarget, internalLink);
    await createDirectoryLink(externalTarget, externalLink);

    const internalResult = await getFileDetails(path.join(internalLink, "internal.txt"));
    expect("error" in internalResult).toBe(false);
    if ("error" in internalResult) return;
    expect(internalResult.fullPath).toBe(
      await fs.realpath(path.join(internalTarget, "internal.txt")),
    );

    expect(await getFileDetails(path.join(externalLink, "external.txt"))).toEqual({
      error: t("ls.access_denied"),
    });
  });
});
