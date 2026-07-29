import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, InlineKeyboard } from "grammy";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import type { UserMessageItem } from "../../../src/app/services/message-history-service.js";
import { handleMessagesCallback } from "../../../src/bot/callbacks/message-history-callback-handler.js";
import {
  buildMessageDetailKeyboard,
  buildMessagesListKeyboard,
  MESSAGES_CALLBACK_BACK,
  MESSAGES_CALLBACK_CANCEL,
  MESSAGES_CALLBACK_FORK,
  MESSAGES_CALLBACK_PREFIX,
  MESSAGES_CALLBACK_REVERT,
} from "../../../src/bot/menus/message-history-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  opencodeClientSessionRevertMock: vi.fn<() => Promise<{ error?: unknown }>>(),
  opencodeClientSessionForkMock: vi.fn<() => Promise<{ data?: { id: string; title: string }; error?: unknown }>>(),
  setCurrentSessionMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  ingestSessionInfoForCacheMock: vi.fn<() => Promise<void>>(),
  attachToSessionMock: vi.fn<() => Promise<void>>(),
  loadLatestAssistantResponseMock: vi.fn<() => Promise<string | null>>(),
  isForegroundBusyMock: vi.fn<() => boolean>(),
  replyBusyBlockedMock: vi.fn<() => Promise<void>>(),
  safeBackgroundTaskMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  loggerInfoMock: vi.fn(),
  loggerDebugMock: vi.fn(),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      revert: mocked.opencodeClientSessionRevertMock,
      fork: mocked.opencodeClientSessionForkMock,
    },
  },
}));

vi.mock("../../../src/app/services/session-service.js", () => ({
  setCurrentSession: mocked.setCurrentSessionMock,
}));

vi.mock("../../../src/app/managers/interaction-manager.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/managers/interaction-manager.js")>()),
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/app/services/session-cache-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/services/session-cache-service.js")>()),
  ingestSessionInfoForCache: mocked.ingestSessionInfoForCacheMock,
}));

vi.mock("../../../src/app/services/attach-service.js", () => ({
  attachToSession: mocked.attachToSessionMock,
}));

vi.mock("../../../src/app/services/message-history-service.js", () => ({
  loadLatestAssistantResponse: mocked.loadLatestAssistantResponseMock,
}));

vi.mock("../../../src/app/services/run-control-service.js", () => ({
  isForegroundBusy: mocked.isForegroundBusyMock,
}));

vi.mock("../../../src/bot/messages/busy-blocked-renderer.js", () => ({
  replyBusyBlocked: mocked.replyBusyBlockedMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    error: mocked.loggerErrorMock,
    info: mocked.loggerInfoMock,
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

vi.mock("../../../src/bot/messages/assistant-rendering.js", () => ({
  renderAssistantFinalPartsSafe: vi.fn(() => [{ type: "text", text: "reply" }]),
}));

vi.mock("../../../src/bot/messages/telegram-text.js", () => ({
  sendRenderedBotPart: vi.fn().mockResolvedValue(undefined),
}));

function createBotApi(): Context["api"] {
  return {
    sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
    deleteMessage: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
  } as unknown as Context["api"];
}

function createMessagesContext(data: string, messageId: number): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: { message_id: messageId },
    } as Context["callbackQuery"],
    api: createBotApi(),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue({ message_id: 100 }),
  } as unknown as Context;
}

function createDeps() {
  return {
    bot: { api: createBotApi() },
    ensureEventSubscription: vi.fn().mockResolvedValue(undefined),
  };
}

const sampleMessages: UserMessageItem[] = [
  { id: "msg-1", text: "First message content", created: 1000 },
  { id: "msg-2", text: "Second message content", created: 2000 },
  { id: "msg-3", text: "Third message content", created: 3000 },
];

function setupInteractionList(messageId: number): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "messages",
      stage: "list",
      messageId,
      projectDirectory: "D:/repo",
      sessionId: "session-1",
      messages: sampleMessages,
      page: 0,
    },
  });
}

function setupInteractionDetail(messageId: number, selectedIndex: number): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "messages",
      stage: "detail",
      messageId,
      projectDirectory: "D:/repo",
      sessionId: "session-1",
      messages: sampleMessages,
      page: 0,
      selectedIndex,
    },
  });
}

describe("bot/callbacks/message-history-callback-handler", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");

    mocked.opencodeClientSessionRevertMock.mockReset();
    mocked.opencodeClientSessionForkMock.mockReset();
    mocked.opencodeClientSessionRevertMock.mockResolvedValue({ error: null });
    mocked.opencodeClientSessionForkMock.mockResolvedValue({
      data: { id: "forked-1", title: "Forked Session" },
      error: null,
    });
    mocked.isForegroundBusyMock.mockReturnValue(false);
    mocked.loadLatestAssistantResponseMock.mockResolvedValue("Latest response text");
    mocked.safeBackgroundTaskMock.mockImplementation(() => {});
    mocked.setCurrentSessionMock.mockClear();
    mocked.clearAllInteractionStateMock.mockClear();
    mocked.ingestSessionInfoForCacheMock.mockClear();
    mocked.attachToSessionMock.mockClear();
    mocked.loggerErrorMock.mockClear();
    mocked.loggerInfoMock.mockClear();
    mocked.replyBusyBlockedMock.mockClear();
  });

  it("returns false when data does not start with MESSAGES_CALLBACK_PREFIX", async () => {
    const ctx = createMessagesContext("other:data", 500);
    const result = await handleMessagesCallback(ctx, createDeps());
    expect(result).toBe(false);
  });

  it("handles busy state", async () => {
    mocked.isForegroundBusyMock.mockReturnValue(true);
    const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:0`, 500);
    const result = await handleMessagesCallback(ctx, createDeps());
    expect(result).toBe(true);
    expect(mocked.replyBusyBlockedMock).toHaveBeenCalledWith(ctx);
  });

  it("shows inactive callback when metadata is missing", async () => {
    const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:0`, 500);
    const result = await handleMessagesCallback(ctx, createDeps());
    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "messages.inactive_callback",
      show_alert: true,
    });
  });

  it("shows inactive callback when messageId does not match", async () => {
    setupInteractionList(500);
    const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:0`, 999);
    const result = await handleMessagesCallback(ctx, createDeps());
    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "messages.inactive_callback",
      show_alert: true,
    });
  });

  describe("revert", () => {
    it("reverts a message in detail stage", async () => {
      setupInteractionDetail(500, 0);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_REVERT, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(mocked.opencodeClientSessionRevertMock).toHaveBeenCalledWith({
        sessionID: "session-1",
        directory: "D:/repo",
        messageID: "msg-1",
      });
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("shows inactive when revert is called from list stage", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_REVERT, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "messages.inactive_callback",
        show_alert: true,
      });
      expect(mocked.opencodeClientSessionRevertMock).not.toHaveBeenCalled();
    });

    it("handles revert error", async () => {
      mocked.opencodeClientSessionRevertMock.mockRejectedValue(new Error("revert failed"));
      setupInteractionDetail(500, 0);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_REVERT, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
      expect(ctx.editMessageText).toHaveBeenCalledWith("messages.revert_error", { reply_markup: undefined });
      expect(interactionManager.getSnapshot()).toBeNull();
    });
  });

  describe("fork", () => {
    it("forks a session in detail stage", async () => {
      setupInteractionDetail(500, 1);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_FORK, 500);
      mocked.attachToSessionMock.mockResolvedValue(undefined);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(mocked.opencodeClientSessionForkMock).toHaveBeenCalledWith({
        sessionID: "session-1",
        directory: "D:/repo",
        messageID: "msg-2",
      });
      expect(mocked.setCurrentSessionMock).toHaveBeenCalledWith({
        id: "forked-1",
        title: "Forked Session",
        directory: "D:/repo",
      });
      expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith("session_forked");
      expect(mocked.ingestSessionInfoForCacheMock).toHaveBeenCalled();
      expect(mocked.attachToSessionMock).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("shows inactive when fork is called from list stage", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_FORK, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "messages.inactive_callback",
        show_alert: true,
      });
      expect(mocked.opencodeClientSessionForkMock).not.toHaveBeenCalled();
    });

    it("handles fork error", async () => {
      setupInteractionDetail(500, 0);
      mocked.opencodeClientSessionForkMock.mockRejectedValue(new Error("fork failed"));
      const ctx = createMessagesContext(MESSAGES_CALLBACK_FORK, 500);
      mocked.attachToSessionMock.mockResolvedValue(undefined);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
      expect(ctx.editMessageText).toHaveBeenCalledWith("messages.fork_error", { reply_markup: undefined });
      expect(interactionManager.getSnapshot()).toBeNull();
    });
  });

  describe("back", () => {
    it("navigates back from detail to list", async () => {
      setupInteractionDetail(500, 0);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_BACK, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      const state = interactionManager.getSnapshot();
      expect(state?.kind).toBe("custom");
      expect(state?.metadata.stage).toBe("list");
    });

    it("shows inactive when back is called from list stage", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_BACK, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "messages.inactive_callback",
        show_alert: true,
      });
    });
  });

  describe("cancel", () => {
    it("cancels and clears interaction", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(MESSAGES_CALLBACK_CANCEL, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "messages.cancelled_callback" });
      expect(ctx.deleteMessage).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });
  });

  describe("page navigation", () => {
    it("navigates to a valid page", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}page:0`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      const state = interactionManager.getSnapshot();
      expect(state?.metadata.page).toBe(0);
      expect(state?.metadata.stage).toBe("list");
    });

    it("shows page empty when page is out of range", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}page:999`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "messages.page_empty_callback" });
    });

    it("shows processing error when page is called from detail stage", async () => {
      setupInteractionDetail(500, 0);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}page:0`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "callback.processing_error",
        show_alert: true,
      });
    });
  });

  describe("message selection", () => {
    it("selects a message and transitions to detail", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:1`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      const state = interactionManager.getSnapshot();
      expect(state?.metadata.stage).toBe("detail");
      expect(state?.metadata.selectedIndex).toBe(1);
    });

    it("shows inactive callback when message index is out of bounds", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:999`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "messages.inactive_callback",
        show_alert: true,
      });
    });
  });

  describe("error handling", () => {
    it("catches unexpected errors and clears interaction", async () => {
      setupInteractionList(500);
      // cause an error by making editMessageText throw
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}select:0`, 500);
      ctx.editMessageText = vi.fn().mockRejectedValue(new Error("edit failed"));
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("shows processing error for unknown callback data", async () => {
      setupInteractionList(500);
      const ctx = createMessagesContext(`${MESSAGES_CALLBACK_PREFIX}unknown:thing`, 500);
      const result = await handleMessagesCallback(ctx, createDeps());
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "callback.processing_error",
        show_alert: true,
      });
    });
  });
});
