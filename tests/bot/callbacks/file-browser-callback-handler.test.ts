import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";

const mocked = vi.hoisted(() => ({
  getProjectRoot: vi.fn(),
  isPathWithinDirectory: vi.fn(),
  isWithinAllowedRoot: vi.fn(),
  isWithinProjectRoot: vi.fn(),
  pathToDisplayPath: vi.fn(),
  isForegroundBusy: vi.fn(),
  getProjectByWorktree: vi.fn(),
  upsertSessionDirectory: vi.fn(),
  replyBusyBlocked: vi.fn(),
  ensureActiveInlineMenu: vi.fn(),
  clearActiveInlineMenu: vi.fn(),
  sendDownloadedFile: vi.fn(),
  switchToProject: vi.fn(),
  createProjectSwitchPresentation: vi.fn(() => ({})),
  buildOpenRootsKeyboard: vi.fn(),
  clearLsPathIndex: vi.fn(),
  clearOpenPathIndex: vi.fn(),
  decodeLsBackCallback: vi.fn(),
  decodeLsFileCallback: vi.fn(),
  decodeLsPaginationCallback: vi.fn(),
  decodeLsPathFromCallback: vi.fn(),
  decodeOpenPaginationCallback: vi.fn(),
  decodeOpenPathFromCallback: vi.fn(),
  renderLsBrowseView: vi.fn(),
  renderLsFileDetailsView: vi.fn(),
  renderOpenBrowseView: vi.fn(),
  t: vi.fn((key: string, _params?: Record<string, unknown>) => key),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("../../../src/app/services/file-browser-service.js", () => ({
  getProjectRoot: mocked.getProjectRoot,
  isPathWithinDirectory: mocked.isPathWithinDirectory,
  isWithinAllowedRoot: mocked.isWithinAllowedRoot,
  isWithinProjectRoot: mocked.isWithinProjectRoot,
  pathToDisplayPath: mocked.pathToDisplayPath,
}));

vi.mock("../../../src/app/services/run-control-service.js", () => ({
  isForegroundBusy: mocked.isForegroundBusy,
}));

vi.mock("../../../src/app/services/project-service.js", () => ({
  getProjectByWorktree: mocked.getProjectByWorktree,
}));

vi.mock("../../../src/app/services/session-cache-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/services/session-cache-service.js")>()),
  upsertSessionDirectory: mocked.upsertSessionDirectory,
}));

vi.mock("../../../src/app/services/project-switch-service.js", () => ({
  switchToProject: mocked.switchToProject,
}));

vi.mock("../../../src/bot/services/project-switch-presentation.js", () => ({
  createProjectSwitchPresentation: mocked.createProjectSwitchPresentation,
}));

vi.mock("../../../src/i18n/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/i18n/index.js")>()),
  t: mocked.t,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

vi.mock("../../../src/bot/messages/busy-blocked-renderer.js", () => ({
  replyBusyBlocked: mocked.replyBusyBlocked,
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
  clearActiveInlineMenu: mocked.clearActiveInlineMenu,
}));

vi.mock("../../../src/bot/messages/send-downloaded-file.js", () => ({
  sendDownloadedFile: mocked.sendDownloadedFile,
}));

vi.mock("../../../src/bot/menus/file-browser-menu.js", () => ({
  LS_CALLBACK_PREFIX: "ls:",
  LS_CALLBACK_NAV_PREFIX: "ls:nav:",
  LS_CALLBACK_DOWNLOAD_PREFIX: "ls:dl:",
  OPEN_CALLBACK_PREFIX: "open:",
  OPEN_CALLBACK_NAV_PREFIX: "open:nav:",
  OPEN_CALLBACK_SELECT_PREFIX: "open:select:",
  OPEN_CALLBACK_ROOTS: "open:roots",
  buildOpenRootsKeyboard: mocked.buildOpenRootsKeyboard,
  clearLsPathIndex: mocked.clearLsPathIndex,
  clearOpenPathIndex: mocked.clearOpenPathIndex,
  decodeLsBackCallback: mocked.decodeLsBackCallback,
  decodeLsFileCallback: mocked.decodeLsFileCallback,
  decodeLsPaginationCallback: mocked.decodeLsPaginationCallback,
  decodeLsPathFromCallback: mocked.decodeLsPathFromCallback,
  decodeOpenPaginationCallback: mocked.decodeOpenPaginationCallback,
  decodeOpenPathFromCallback: mocked.decodeOpenPathFromCallback,
  renderLsBrowseView: mocked.renderLsBrowseView,
  renderLsFileDetailsView: mocked.renderLsFileDetailsView,
  renderOpenBrowseView: mocked.renderOpenBrowseView,
}));

import {
  clearSessionDirectories,
  handleLsCallback,
  handleOpenCallback,
  resolveInitialLsDirectory,
} from "../../../src/bot/callbacks/file-browser-callback-handler.js";

function createCallbackContext(
  data: string | undefined,
  messageId: number = 100,
): Context {
  return {
    chat: { id: 777 },
    callbackQuery: data
      ? ({
          data,
          message: { message_id: messageId },
        } as Context["callbackQuery"])
      : undefined,
    from: { id: 42 },
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    api: {} as Context["api"],
  } as unknown as Context;
}

describe("clearSessionDirectories", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("clears the session directories map", () => {
    // Populate via resolveInitialLsDirectory with a cached directory
    mocked.getProjectRoot.mockReturnValue("/project");
    mocked.isPathWithinDirectory.mockReturnValue(true);
    const dir = resolveInitialLsDirectory(42);
    expect(dir).toBe("/project");

    clearSessionDirectories();

    // After clearing, resolveInitialLsDirectory should still return project root
    // but the cached entry is gone
    mocked.isPathWithinDirectory.mockReturnValue(false);
    const dirAfter = resolveInitialLsDirectory(42);
    expect(dirAfter).toBe("/project");
  });
});

describe("handleLsCallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns false when data is undefined", async () => {
    const ctx = createCallbackContext(undefined);
    const result = await handleLsCallback(ctx);
    expect(result).toBe(false);
  });

  it("returns false when data does not start with ls:", async () => {
    const ctx = createCallbackContext("unknown:data");
    const result = await handleLsCallback(ctx);
    expect(result).toBe(false);
  });

  it("handles busy state", async () => {
    mocked.isForegroundBusy.mockReturnValue(true);
    const ctx = createCallbackContext("ls:nav:/project");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.replyBusyBlocked).toHaveBeenCalledWith(ctx);
  });

  it("handles inactive menu", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createCallbackContext("ls:nav:/project");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
  });

  it("handles navigation callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue("/project/subdir");
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsBrowseView.mockResolvedValue({
      text: "browse view",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("ls:nav:/project/subdir");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderLsBrowseView).toHaveBeenCalledWith("/project/subdir", 0);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.editMessageText).toHaveBeenCalledWith("browse view", {
      parse_mode: "HTML",
      reply_markup: expect.any(Object),
    });
  });

  it("handles navigation to path outside project root", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue("/outside");
    mocked.isWithinProjectRoot.mockReturnValue(false);

    const ctx = createCallbackContext("ls:nav:/outside");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "ls.access_denied" });
  });

  it("handles pagination callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue({ path: "/project", page: 2 });
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsBrowseView.mockResolvedValue({
      text: "page 2",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("ls:page:2");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderLsBrowseView).toHaveBeenCalledWith("/project", 2);
  });

  it("handles pagination to path outside project root", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue({ path: "/outside", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(false);

    const ctx = createCallbackContext("ls:page:0");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "ls.access_denied" });
  });

  it("handles file details callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue({ path: "/project/file.ts", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsFileDetailsView.mockResolvedValue({
      text: "file details",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("ls:file:/project/file.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderLsFileDetailsView).toHaveBeenCalledWith("/project/file.ts", 0);
  });

  it("handles file details for path outside project root", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue({ path: "/outside/file.ts", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(false);

    const ctx = createCallbackContext("ls:file:/outside/file.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "ls.access_denied" });
  });

  it("handles download callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/project/file.ts"); // download
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.sendDownloadedFile.mockResolvedValue(true);

    const ctx = createCallbackContext("ls:dl:/project/file.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.sendDownloadedFile).toHaveBeenCalledWith(ctx, "/project/file.ts", {
      announce: false,
    });
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("ls_downloaded");
    expect(mocked.clearLsPathIndex).toHaveBeenCalled();
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
  });

  it("handles download for path outside project root", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/outside/file.ts"); // download
    mocked.isWithinProjectRoot.mockReturnValue(false);

    const ctx = createCallbackContext("ls:dl:/outside/file.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "ls.access_denied" });
  });

  it("handles back callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce(null); // download
    mocked.decodeLsBackCallback.mockReturnValue({ path: "/project", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsBrowseView.mockResolvedValue({
      text: "back view",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("ls:back:/project");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderLsBrowseView).toHaveBeenCalledWith("/project", 0);
  });

  it("handles back callback to path outside project root", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce(null); // download
    mocked.decodeLsBackCallback.mockReturnValue({ path: "/outside", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(false);

    const ctx = createCallbackContext("ls:back:/outside");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "ls.access_denied" });
  });

  it("returns false when no callback matches", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce(null); // download
    mocked.decodeLsBackCallback.mockReturnValue(null);

    const ctx = createCallbackContext("ls:unknown");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(false);
  });

  it("handles error during processing", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockImplementation(() => {
      throw new Error("unexpected error");
    });

    const ctx = createCallbackContext("ls:nav:/project");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Ls] Error handling callback:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "callback.processing_error" });
  });

  it("handles browse view with error", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue("/project/missing");
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsBrowseView.mockResolvedValue({ error: "directory not found" });

    const ctx = createCallbackContext("ls:nav:/project/missing");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "directory not found" });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles file details view with error", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue({ path: "/project/missing.ts", page: 0 });
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.renderLsFileDetailsView.mockResolvedValue({ error: "file not found" });

    const ctx = createCallbackContext("ls:file:/project/missing.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "file not found" });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles download when sendDownloadedFile returns false", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeLsPathFromCallback.mockReturnValue(null);
    mocked.decodeLsPaginationCallback.mockReturnValue(null);
    mocked.decodeLsFileCallback.mockReturnValue(null);
    mocked.decodeLsPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/project/file.ts"); // download
    mocked.isWithinProjectRoot.mockReturnValue(true);
    mocked.sendDownloadedFile.mockResolvedValue(false);

    const ctx = createCallbackContext("ls:dl:/project/file.ts");
    const result = await handleLsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.clearActiveInlineMenu).not.toHaveBeenCalled();
    expect(mocked.clearLsPathIndex).not.toHaveBeenCalled();
    expect(ctx.deleteMessage).not.toHaveBeenCalled();
  });
});

describe("handleOpenCallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns false when data is undefined", async () => {
    const ctx = createCallbackContext(undefined);
    const result = await handleOpenCallback(ctx);
    expect(result).toBe(false);
  });

  it("returns false when data does not start with open:", async () => {
    const ctx = createCallbackContext("unknown:data");
    const result = await handleOpenCallback(ctx);
    expect(result).toBe(false);
  });

  it("handles busy state", async () => {
    mocked.isForegroundBusy.mockReturnValue(true);
    const ctx = createCallbackContext("open:roots");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.replyBusyBlocked).toHaveBeenCalledWith(ctx);
  });

  it("handles inactive menu", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createCallbackContext("open:roots");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
  });

  it("handles roots callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.buildOpenRootsKeyboard.mockReturnValue({} as never);

    const ctx = createCallbackContext("open:roots");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.buildOpenRootsKeyboard).toHaveBeenCalledOnce();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.editMessageText).toHaveBeenCalledWith("open.select_root", {
      reply_markup: expect.any(Object),
    });
  });

  it("handles navigation callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue("/some/path");
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.renderOpenBrowseView.mockResolvedValue({
      text: "open browse",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("open:nav:/some/path");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderOpenBrowseView).toHaveBeenCalledWith("/some/path", 0);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.editMessageText).toHaveBeenCalledWith("open browse", {
      reply_markup: expect.any(Object),
    });
  });

  it("handles navigation to path outside allowed roots", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue("/restricted");
    mocked.isWithinAllowedRoot.mockReturnValue(false);

    const ctx = createCallbackContext("open:nav:/restricted");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "open.access_denied" });
  });

  it("handles pagination callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue({ path: "/some/path", page: 1 });
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.renderOpenBrowseView.mockResolvedValue({
      text: "page 1",
      keyboard: {} as never,
    });

    const ctx = createCallbackContext("open:page:1");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.renderOpenBrowseView).toHaveBeenCalledWith("/some/path", 1);
  });

  it("handles pagination to path outside allowed roots", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue({ path: "/restricted", page: 0 });
    mocked.isWithinAllowedRoot.mockReturnValue(false);

    const ctx = createCallbackContext("open:page:0");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "open.access_denied" });
  });

  it("handles select callback", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue(null);
    mocked.decodeOpenPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/selected/path"); // select
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.pathToDisplayPath.mockReturnValue("display/path");
    mocked.upsertSessionDirectory.mockResolvedValue(undefined);
    mocked.getProjectByWorktree.mockResolvedValue({
      id: "p1",
      worktree: "/selected/path",
      name: "Project",
    });
    mocked.switchToProject.mockResolvedValue({} as never);

    const ctx = createCallbackContext("open:select:/selected/path");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.upsertSessionDirectory).toHaveBeenCalledWith(
      "/selected/path",
      expect.any(Number),
    );
    expect(mocked.getProjectByWorktree).toHaveBeenCalledWith("/selected/path");
    expect(mocked.switchToProject).toHaveBeenCalledWith(
      ctx,
      { id: "p1", worktree: "/selected/path", name: "display/path" },
      "open_project_selected",
      expect.objectContaining({
        ensureEventSubscription: undefined,
        presentation: expect.any(Object),
      }),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("open.selected", {
      reply_markup: expect.any(Object),
    });
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
    expect(mocked.clearOpenPathIndex).toHaveBeenCalledOnce();
  });

  it("handles select for path outside allowed roots", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue(null);
    mocked.decodeOpenPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/restricted"); // select
    mocked.isWithinAllowedRoot.mockReturnValue(false);

    const ctx = createCallbackContext("open:select:/restricted");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "open.access_denied" });
  });

  it("returns false when no callback matches", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue(null);
    mocked.decodeOpenPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce(null); // select

    const ctx = createCallbackContext("open:unknown");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(false);
  });

  it("handles error during processing", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockImplementation(() => {
      throw new Error("unexpected error");
    });

    const ctx = createCallbackContext("open:nav:/path");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Bot] Error handling open callback:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "callback.processing_error" });
  });

  it("handles browse view with error", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue("/missing");
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.renderOpenBrowseView.mockResolvedValue({ error: "path not found" });

    const ctx = createCallbackContext("open:nav:/missing");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "path not found" });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles select error gracefully", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue(null);
    mocked.decodeOpenPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/selected/path"); // select
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.pathToDisplayPath.mockReturnValue("display/path");
    mocked.upsertSessionDirectory.mockRejectedValue(new Error("db error"));

    const ctx = createCallbackContext("open:select:/selected/path");
    const result = await handleOpenCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Bot] Error selecting directory:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "callback.processing_error" });
    expect(ctx.reply).toHaveBeenCalledWith("open.select_error");
  });

  it("passes ensureEventSubscription from deps to switchToProject", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.decodeOpenPathFromCallback.mockReturnValue(null);
    mocked.decodeOpenPaginationCallback.mockReturnValue(null);
    mocked.decodeOpenPathFromCallback
      .mockReturnValueOnce(null)  // nav
      .mockReturnValueOnce("/path"); // select
    mocked.isWithinAllowedRoot.mockReturnValue(true);
    mocked.pathToDisplayPath.mockReturnValue("path");
    mocked.upsertSessionDirectory.mockResolvedValue(undefined);
    mocked.getProjectByWorktree.mockResolvedValue({
      id: "p1",
      worktree: "/path",
    });
    mocked.switchToProject.mockResolvedValue({} as never);

    const ensureEventSubscription = vi.fn();
    const ctx = createCallbackContext("open:select:/path");
    const result = await handleOpenCallback(ctx, { ensureEventSubscription });

    expect(result).toBe(true);
    expect(mocked.switchToProject).toHaveBeenCalledWith(
      ctx,
      expect.any(Object),
      "open_project_selected",
      expect.objectContaining({
        ensureEventSubscription,
      }),
    );
  });
});