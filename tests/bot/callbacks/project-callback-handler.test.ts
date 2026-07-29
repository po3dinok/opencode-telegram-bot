import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { InlineKeyboard } from "grammy/types";

const mocked = vi.hoisted(() => ({
  clearAllInteractionState: vi.fn(),
  getProjects: vi.fn(),
  isForegroundBusy: vi.fn(),
  switchToProject: vi.fn(),
  t: vi.fn((key: string, _params?: Record<string, unknown>) => key),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() },
  appendInlineMenuCancelButton: vi.fn(
    (keyboard: InlineKeyboard, _menuKind: string) => keyboard,
  ),
  ensureActiveInlineMenu: vi.fn(),
  buildProjectsMenuView: vi.fn(),
  parseProjectPageCallback: vi.fn(),
  replyBusyBlocked: vi.fn(),
  createProjectSwitchPresentation: vi.fn(() => ({})),
}));

vi.mock("../../../src/app/managers/interaction-manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/managers/interaction-manager.js")>()),
  clearAllInteractionState: mocked.clearAllInteractionState,
}));

vi.mock("../../../src/app/services/project-service.js", () => ({
  getProjects: mocked.getProjects,
}));

vi.mock("../../../src/app/services/run-control-service.js", () => ({
  isForegroundBusy: mocked.isForegroundBusy,
}));

vi.mock("../../../src/app/services/project-switch-service.js", () => ({
  switchToProject: mocked.switchToProject,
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

vi.mock("../../../src/bot/menus/project-selection-menu.js", () => ({
  buildProjectsMenuView: mocked.buildProjectsMenuView,
  parseProjectPageCallback: mocked.parseProjectPageCallback,
}));

vi.mock("../../../src/bot/messages/busy-blocked-renderer.js", () => ({
  replyBusyBlocked: mocked.replyBusyBlocked,
}));

vi.mock("../../../src/bot/services/project-switch-presentation.js", () => ({
  createProjectSwitchPresentation: mocked.createProjectSwitchPresentation,
}));

import { handleProjectSelect } from "../../../src/bot/callbacks/project-callback-handler.js";

function createProjectCallbackContext(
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

describe("bot/callbacks/project-callback-handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns false when callbackQuery data is null/empty", async () => {
    const ctx = createProjectCallbackContext(undefined);
    const result = await handleProjectSelect(ctx);
    expect(result).toBe(false);
  });

  it("returns false when data does not match project or page prefix", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(null);
    const ctx = createProjectCallbackContext("unknown:data");
    const result = await handleProjectSelect(ctx);
    expect(result).toBe(false);
  });

  it("handles foreground busy state", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(true);

    const ctx = createProjectCallbackContext("project:some-id");
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.replyBusyBlocked).toHaveBeenCalledWith(ctx);
    expect(mocked.getProjects).not.toHaveBeenCalled();
  });

  it("handles page switching (page callback)", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(1);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const projects = [
      { id: "p1", worktree: "/repo1", name: "Repo 1" },
      { id: "p2", worktree: "/repo2", name: "Repo 2" },
    ];
    mocked.getProjects.mockResolvedValue(projects);

    const menuResult = { text: "project list", keyboard: {} as InlineKeyboard };
    mocked.buildProjectsMenuView.mockResolvedValue(menuResult);

    const ctx = createProjectCallbackContext("projects:page:1", 200);
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "project");
    expect(mocked.getProjects).toHaveBeenCalledOnce();
    expect(mocked.buildProjectsMenuView).toHaveBeenCalledWith(projects, 1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.editMessageText).toHaveBeenCalledWith(menuResult.text, {
      reply_markup: menuResult.keyboard,
    });
  });

  it("handles empty projects list on page callback", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(0);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getProjects.mockResolvedValue([]);

    const ctx = createProjectCallbackContext("projects:page:0", 200);
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("projects.empty");
    expect(mocked.buildProjectsMenuView).not.toHaveBeenCalled();
  });

  it("handles page callback when menu is inactive", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(1);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createProjectCallbackContext("projects:page:1", 200);
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.getProjects).not.toHaveBeenCalled();
  });

  it("handles project selection when menu is inactive", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createProjectCallbackContext("project:p1");
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.getProjects).not.toHaveBeenCalled();
  });

  it("successfully selects a project by id, switches, replies, and deletes message", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const projects = [
      { id: "p1", worktree: "/repo1", name: "Repo One" },
    ];
    mocked.getProjects.mockResolvedValue(projects);

    const fakeKeyboard = {} as never;
    mocked.switchToProject.mockResolvedValue(fakeKeyboard);

    const ctx = createProjectCallbackContext("project:p1", 300);
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.getProjects).toHaveBeenCalledOnce();
    expect(mocked.switchToProject).toHaveBeenCalledWith(
      ctx,
      projects[0],
      "project_switched",
      expect.objectContaining({
        ensureEventSubscription: undefined,
        presentation: expect.any(Object),
      }),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("projects.selected", {
      reply_markup: fakeKeyboard,
    });
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
  });

  it("handles error during project selection", async () => {
    mocked.parseProjectPageCallback.mockReturnValue(null);
    mocked.isForegroundBusy.mockReturnValue(false);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.getProjects.mockRejectedValue(new Error("network failure"));

    const ctx = createProjectCallbackContext("project:p1", 300);
    const result = await handleProjectSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.clearAllInteractionState).toHaveBeenCalledWith("project_select_error");
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Bot] Error selecting project:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("projects.select_error");
  });
});
