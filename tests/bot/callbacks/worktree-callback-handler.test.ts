import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { InlineKeyboard } from "grammy/types";
import type { GitWorktreeContext } from "../../../src/app/types/worktree.js";

const mocked = vi.hoisted(() => ({
  clearAllInteractionState: vi.fn(),
  getProjectByWorktree: vi.fn(),
  isForegroundBusy: vi.fn(),
  switchToProject: vi.fn(),
  getGitWorktreeContext: vi.fn(),
  upsertSessionDirectory: vi.fn(),
  getCurrentProject: vi.fn(),
  t: vi.fn((key: string, _params?: Record<string, unknown>) => key),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() },
  appendInlineMenuCancelButton: vi.fn(
    (keyboard: InlineKeyboard, _menuKind: string) => keyboard,
  ),
  ensureActiveInlineMenu: vi.fn(),
  buildWorktreeMenuView: vi.fn(),
  parseWorktreeIndexCallback: vi.fn(),
  parseWorktreePageCallback: vi.fn(),
  replyBusyBlocked: vi.fn(),
  createProjectSwitchPresentation: vi.fn(() => ({})),
}));

vi.mock("../../../src/app/managers/interaction-manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/managers/interaction-manager.js")>()),
  clearAllInteractionState: mocked.clearAllInteractionState,
}));

vi.mock("../../../src/app/services/project-service.js", () => ({
  getProjectByWorktree: mocked.getProjectByWorktree,
}));

vi.mock("../../../src/app/services/run-control-service.js", () => ({
  isForegroundBusy: mocked.isForegroundBusy,
}));

vi.mock("../../../src/app/services/project-switch-service.js", () => ({
  switchToProject: mocked.switchToProject,
}));

vi.mock("../../../src/app/services/worktree-service.js", () => ({
  getGitWorktreeContext: mocked.getGitWorktreeContext,
}));

vi.mock("../../../src/app/services/session-cache-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/services/session-cache-service.js")>()),
  upsertSessionDirectory: mocked.upsertSessionDirectory,
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProject,
}));

vi.mock("../../../src/i18n/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/i18n/index.js")>()),
  t: mocked.t,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  appendInlineMenuCancelButton: mocked.appendInlineMenuCancelButton,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
}));

vi.mock("../../../src/bot/menus/worktree-selection-menu.js", () => ({
  WORKTREE_CALLBACK_PREFIX: "worktree:",
  buildWorktreeMenuView: mocked.buildWorktreeMenuView,
  parseWorktreeIndexCallback: mocked.parseWorktreeIndexCallback,
  parseWorktreePageCallback: mocked.parseWorktreePageCallback,
}));

vi.mock("../../../src/bot/messages/busy-blocked-renderer.js", () => ({
  replyBusyBlocked: mocked.replyBusyBlocked,
}));

vi.mock("../../../src/bot/services/project-switch-presentation.js", () => ({
  createProjectSwitchPresentation: mocked.createProjectSwitchPresentation,
}));

import { handleWorktreeCallback } from "../../../src/bot/callbacks/worktree-callback-handler.js";

function createWorktreeCallbackContext(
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
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    api: {} as Context["api"],
  } as unknown as Context;
}

function makeGitWorktreeContext(
  overrides?: Partial<GitWorktreeContext>,
): GitWorktreeContext {
  return {
    mainProjectPath: "/main-repo",
    activeWorktreePath: "/main-repo",
    branch: "main",
    isLinkedWorktree: false,
    worktrees: [
      { path: "/main-repo", branch: "main", isCurrent: true, isMain: true },
      {
        path: "/other-worktree",
        branch: "feature",
        isCurrent: false,
        isMain: false,
      },
    ],
    ...overrides,
  };
}

describe("bot/callbacks/worktree-callback-handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns false when data does not start with worktree:", async () => {
    const ctx = createWorktreeCallbackContext("unknown:data");
    const result = await handleWorktreeCallback(ctx);
    expect(result).toBe(false);
  });

  it("returns false when callbackQuery data is null", async () => {
    const ctx = createWorktreeCallbackContext(undefined);
    const result = await handleWorktreeCallback(ctx);
    expect(result).toBe(false);
  });

  it("handles busy state", async () => {
    mocked.isForegroundBusy.mockReturnValue(true);
    const ctx = createWorktreeCallbackContext("worktree:0");
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.replyBusyBlocked).toHaveBeenCalledWith(ctx);
  });

  it("handles inactive menu", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createWorktreeCallbackContext("worktree:0");
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
  });

  it("handles no current project", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue(undefined);

    const ctx = createWorktreeCallbackContext("worktree:0");
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.clearAllInteractionState).toHaveBeenCalledWith(
      "worktree_project_missing",
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("worktree.project_not_selected");
  });

  it("handles not a git repo (null context)", async () => {
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      name: "Repo",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(null);

    const ctx = createWorktreeCallbackContext("worktree:0");
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.clearAllInteractionState).toHaveBeenCalledWith(
      "worktree_git_context_missing",
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "worktree.not_git_repo_callback",
    });
  });

  it("handles page navigation for worktree list", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(0);
    mocked.parseWorktreeIndexCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      name: "Repo",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(makeGitWorktreeContext());

    const menuResult = {
      text: "worktree page 0",
      keyboard: {} as InlineKeyboard,
    };
    mocked.buildWorktreeMenuView.mockReturnValue(menuResult);

    const ctx = createWorktreeCallbackContext(
      "worktree:page:0",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.buildWorktreeMenuView).toHaveBeenCalledOnce();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.editMessageText).toHaveBeenCalledWith(menuResult.text, {
      reply_markup: menuResult.keyboard,
    });
  });

  it("handles empty worktrees on page callback", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(0);
    mocked.parseWorktreeIndexCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      name: "Repo",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(
      makeGitWorktreeContext({ worktrees: [] }),
    );

    const ctx = createWorktreeCallbackContext(
      "worktree:page:0",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "worktree.page_empty_callback",
    });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles invalid index (index is null)", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(null);
    mocked.parseWorktreeIndexCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      name: "Repo",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(makeGitWorktreeContext());

    const ctx = createWorktreeCallbackContext(
      "worktree:invalid",
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "callback.processing_error",
    });
  });

  it("handles selection of already-current worktree", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(null);
    mocked.parseWorktreeIndexCallback.mockReturnValue(0);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/main-repo",
      name: "Main",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(
      makeGitWorktreeContext({
        worktrees: [
          {
            path: "/main-repo",
            branch: "main",
            isCurrent: true,
            isMain: true,
          },
        ],
      }),
    );

    const ctx = createWorktreeCallbackContext(
      "worktree:0",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "worktree.already_selected_callback",
    });
    expect(mocked.switchToProject).not.toHaveBeenCalled();
    expect(mocked.upsertSessionDirectory).not.toHaveBeenCalled();
  });

  it("successfully switches to selected worktree", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(null);
    mocked.parseWorktreeIndexCallback.mockReturnValue(1);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/main-repo",
      name: "Main",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(makeGitWorktreeContext());
    mocked.getProjectByWorktree.mockResolvedValue({
      id: "p2",
      worktree: "/other-worktree",
      name: "Other",
    });

    const fakeKeyboard = {} as never;
    mocked.switchToProject.mockResolvedValue(fakeKeyboard);

    const ctx = createWorktreeCallbackContext(
      "worktree:1",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.upsertSessionDirectory).toHaveBeenCalledWith(
      "/other-worktree",
      expect.any(Number),
    );
    expect(mocked.getProjectByWorktree).toHaveBeenCalledWith(
      "/other-worktree",
    );
    expect(mocked.switchToProject).toHaveBeenCalledWith(
      ctx,
      { id: "p2", worktree: "/other-worktree", name: "/other-worktree" },
      "worktree_switched",
      expect.objectContaining({
        ensureEventSubscription: undefined,
        presentation: expect.any(Object),
      }),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("worktree.selected", {
      reply_markup: fakeKeyboard,
    });
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
  });

  it("handles selection of non-existent worktree index", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(null);
    mocked.parseWorktreeIndexCallback.mockReturnValue(99);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/main-repo",
      name: "Main",
    });
    mocked.getGitWorktreeContext.mockResolvedValue(makeGitWorktreeContext());

    const ctx = createWorktreeCallbackContext(
      "worktree:99",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "worktree.selection_missing_callback",
    });
    expect(mocked.switchToProject).not.toHaveBeenCalled();
  });

  it("handles error by clearing state and answering error", async () => {
    mocked.parseWorktreePageCallback.mockReturnValue(null);
    mocked.parseWorktreeIndexCallback.mockReturnValue(1);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      name: "Repo",
    });
    mocked.getGitWorktreeContext.mockRejectedValue(
      new Error("git error"),
    );

    const ctx = createWorktreeCallbackContext(
      "worktree:1",
      100,
    );
    const result = await handleWorktreeCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.clearAllInteractionState).toHaveBeenCalledWith(
      "worktree_select_error",
    );
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Bot] Error handling worktree callback:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "callback.processing_error",
    });
    expect(ctx.reply).toHaveBeenCalledWith("worktree.select_error");
  });
});
