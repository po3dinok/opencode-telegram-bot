import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, InlineKeyboard } from "grammy";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { handleSessionSelect, handleBackgroundSessionOpen } from "../../../src/bot/callbacks/session-callback-handler.js";
import { SESSION_CALLBACK_PREFIX } from "../../../src/bot/menus/session-selection-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  opencodeClientSessionGetMock: vi.fn<() => Promise<{ data?: { id: string; title: string }; error?: unknown }>>(),
  opencodeClientSessionListMock: vi.fn<() => Promise<{ data?: Array<{ id: string; title: string; directory: string; time: { created: number } }>; error?: unknown }>>(),
  getCurrentProjectMock: vi.fn<() => { id: string; worktree: string } | undefined>(),
  setCurrentSessionMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  isForegroundBusyMock: vi.fn<() => boolean>(),
  ensureActiveInlineMenuMock: vi.fn<() => Promise<boolean>>(),
  appendInlineMenuCancelButtonMock: vi.fn<(keyboard: InlineKeyboard, kind: string) => void>(),
  replyBusyBlockedMock: vi.fn<() => Promise<void>>(),
  safeBackgroundTaskMock: vi.fn(),
  loadSessionPageMock: vi.fn<() => Promise<{ sessions: Array<{ id: string; title: string; directory: string; time: { created: number } }>; hasNext: boolean; page: number }>>(),
  buildSessionSelectionMenuViewMock: vi.fn<() => { text: string; keyboard: InlineKeyboard }>(),
  attachToSessionMock: vi.fn<() => Promise<void>>(),
  resolveProjectAgentMock: vi.fn<() => Promise<string>>(),
  loggerErrorMock: vi.fn(),
  loggerInfoMock: vi.fn(),
  loggerWarnMock: vi.fn(),
  loggerDebugMock: vi.fn(),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      get: mocked.opencodeClientSessionGetMock,
      list: mocked.opencodeClientSessionListMock,
    },
  },
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
}));

vi.mock("../../../src/app/services/session-service.js", () => ({
  setCurrentSession: mocked.setCurrentSessionMock,
}));

vi.mock("../../../src/app/managers/interaction-manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/managers/interaction-manager.js")>()),
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/app/services/run-control-service.js", () => ({
  isForegroundBusy: mocked.isForegroundBusyMock,
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenuMock,
  appendInlineMenuCancelButton: mocked.appendInlineMenuCancelButtonMock,
}));

vi.mock("../../../src/bot/menus/session-selection-menu.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/bot/menus/session-selection-menu.js")>()),
  loadSessionPage: mocked.loadSessionPageMock,
  buildSessionSelectionMenuView: mocked.buildSessionSelectionMenuViewMock,
}));

vi.mock("../../../src/bot/messages/busy-blocked-renderer.js", () => ({
  replyBusyBlocked: mocked.replyBusyBlockedMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    error: mocked.loggerErrorMock,
    info: mocked.loggerInfoMock,
    warn: mocked.loggerWarnMock,
    debug: mocked.loggerDebugMock,
  },
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

vi.mock("../../../src/config.js", () => ({
  config: {
    bot: {
      sessionsListLimit: 5,
      messagesListLimit: 10,
      locale: "en",
      messageFormatMode: "markdown",
    },
    telegram: { token: "test", allowedUserId: 777, proxyUrl: "" },
    opencode: { apiUrl: "http://localhost:4096", username: "opencode", password: "", model: { provider: "openai", modelId: "gpt-5" } },
    server: { logLevel: "error" },
    files: { maxFileSizeKb: 100 },
    stt: { apiUrl: "", apiKey: "", model: "", language: "" },
  },
}));

vi.mock("../../../src/i18n/index.js", () => ({
  t: (key: string) => key,
}));

vi.mock("../../../src/app/services/attach-service.js", () => ({
  attachToSession: mocked.attachToSessionMock,
}));

vi.mock("../../../src/app/services/agent-selection-service.js", () => ({
  resolveProjectAgent: mocked.resolveProjectAgentMock,
}));

function createBotApi(): Context["api"] {
  return {
    sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
    deleteMessage: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
  } as unknown as Context["api"];
}

function createSessionSelectContext(data: string, messageId: number, api?: Context["api"]): Context {
  const botApi = api ?? createBotApi();
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: { message_id: messageId },
    } as Context["callbackQuery"],
    api: botApi,
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue({ message_id: 100 }),
  } as unknown as Context;
}

function createDeps(): { bot: { api: Context["api"] }; ensureEventSubscription: ReturnType<typeof vi.fn> } {
  return {
    bot: { api: createBotApi() },
    ensureEventSubscription: vi.fn().mockResolvedValue(undefined),
  } as unknown as { bot: { api: Context["api"] }; ensureEventSubscription: ReturnType<typeof vi.fn> };
}

describe("bot/callbacks/session-callback-handler", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");

    mocked.getCurrentProjectMock.mockReturnValue({ id: "project-1", worktree: "D:/repo" });
    mocked.opencodeClientSessionGetMock.mockReset();
    mocked.opencodeClientSessionListMock.mockReset();
    mocked.opencodeClientSessionGetMock.mockResolvedValue({
      data: { id: "session-1", title: "Test Session" },
      error: null,
    });
    mocked.opencodeClientSessionListMock.mockResolvedValue({
      data: [{ id: "session-1", title: "Test Session", directory: "D:/repo", time: { created: 1000 } }],
      error: null,
    });
    mocked.isForegroundBusyMock.mockReturnValue(false);
    mocked.ensureActiveInlineMenuMock.mockResolvedValue(true);
    mocked.loadSessionPageMock.mockResolvedValue({
      sessions: [{ id: "session-1", title: "Test Session", directory: "D:/repo", time: { created: 1000 } }],
      hasNext: false,
      page: 0,
    });
    mocked.buildSessionSelectionMenuViewMock.mockReturnValue({
      text: "Select a session:",
      keyboard: new (require("grammy").InlineKeyboard)(),
    });
    mocked.attachToSessionMock.mockResolvedValue(undefined);
    mocked.resolveProjectAgentMock.mockResolvedValue("build");
    mocked.safeBackgroundTaskMock.mockImplementation(() => {});
    mocked.clearAllInteractionStateMock.mockClear();
    mocked.setCurrentSessionMock.mockClear();
    mocked.loggerErrorMock.mockClear();
    mocked.loggerInfoMock.mockClear();
    mocked.loggerWarnMock.mockClear();
    mocked.loggerDebugMock.mockClear();
    mocked.appendInlineMenuCancelButtonMock.mockClear();
    mocked.replyBusyBlockedMock.mockClear();
  });

  describe("handleSessionSelect", () => {
    it("returns false when data does not start with SESSION_CALLBACK_PREFIX", async () => {
      const ctx = createSessionSelectContext("other:data", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(false);
    });

    it("handles busy state", async () => {
      mocked.isForegroundBusyMock.mockReturnValue(true);
      const ctx = createSessionSelectContext(`${SESSION_CALLBACK_PREFIX}session-1`, 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.replyBusyBlockedMock).toHaveBeenCalledWith(ctx);
    });

    it("handles inactive inline menu", async () => {
      mocked.ensureActiveInlineMenuMock.mockResolvedValue(false);
      const ctx = createSessionSelectContext(`${SESSION_CALLBACK_PREFIX}session-1`, 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.ensureActiveInlineMenuMock).toHaveBeenCalledWith(ctx, "session");
    });

    it("handles page navigation", async () => {
      const ctx = createSessionSelectContext("session:page:1", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.loadSessionPageMock).toHaveBeenCalledWith("D:/repo", 1, 5);
      expect(mocked.buildSessionSelectionMenuViewMock).toHaveBeenCalled();
      expect(mocked.appendInlineMenuCancelButtonMock).toHaveBeenCalled();
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    });

    it("handles page navigation when page is empty", async () => {
      mocked.loadSessionPageMock.mockResolvedValue({ sessions: [], hasNext: false, page: 1 });
      const ctx = createSessionSelectContext("session:page:1", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "sessions.page_empty_callback" });
    });

    it("handles session selection", async () => {
      const ctx = createSessionSelectContext("session:session-1", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.opencodeClientSessionGetMock).toHaveBeenCalledWith({
        sessionID: "session-1",
        directory: "D:/repo",
      });
      expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith({
        id: "session-1",
        title: "Test Session",
        directory: "D:/repo",
      });
      expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith("session_switched");
      expect(mocked.attachToSessionMock).toHaveBeenCalled();
      expect(ctx.deleteMessage).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    });

    it("shows project missing error when no current project", async () => {
      mocked.getCurrentProjectMock.mockReturnValue(undefined);
      const ctx = createSessionSelectContext("session:session-1", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith("session_select_project_missing");
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith("sessions.select_project_first");
    });

    it("handles page load error", async () => {
      mocked.loadSessionPageMock.mockRejectedValue(new Error("load failed"));
      const ctx = createSessionSelectContext("session:page:0", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "sessions.page_load_error_callback" });
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
    });

    it("handles general error during session selection", async () => {
      mocked.opencodeClientSessionGetMock.mockRejectedValue(new Error("api error"));
      const ctx = createSessionSelectContext("session:session-1", 500);
      const deps = createDeps();
      const result = await handleSessionSelect(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
      expect(ctx.reply).toHaveBeenCalledWith("sessions.select_error");
    });
  });

  describe("handleBackgroundSessionOpen", () => {
    it("returns false when callback data can't be parsed", async () => {
      const ctx = createSessionSelectContext("other:data", 500);
      const deps = createDeps();
      const result = await handleBackgroundSessionOpen(ctx, deps);
      expect(result).toBe(false);
    });

    it("handles busy state", async () => {
      mocked.isForegroundBusyMock.mockReturnValue(true);
      // real parseBackgroundSessionCallback parses "background-session:a:session-1"
      const ctx = createSessionSelectContext("background-session:a:session-1", 500);
      const deps = createDeps();
      const result = await handleBackgroundSessionOpen(ctx, deps);
      expect(result).toBe(true);
      expect(mocked.replyBusyBlockedMock).toHaveBeenCalledWith(ctx);
    });
  });
});
