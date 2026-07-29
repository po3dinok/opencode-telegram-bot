import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { handleCompactConfirm } from "../../../src/bot/callbacks/context-control-callback-handler.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  getStoredModel: vi.fn(),
  summarizeMock: vi.fn(),
  clearActiveInlineMenu: vi.fn(),
  ensureActiveInlineMenu: vi.fn(),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/app/services/session-service.js", () => ({
  getCurrentSession: mocked.getCurrentSession,
}));

vi.mock("../../../src/app/services/model-selection-service.js", () => ({
  getStoredModel: mocked.getStoredModel,
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      summarize: mocked.summarizeMock,
    },
  },
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  clearActiveInlineMenu: mocked.clearActiveInlineMenu,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

const TEST_SESSION = {
  id: "session-1",
  title: "Test Session",
  directory: "/test/dir",
};

const TEST_MODEL = {
  providerID: "test-provider",
  modelID: "test-model",
  variant: "default" as const,
};

function createContextControlContext(data: string, messageId: number): Context {
  return {
    chat: { id: 123 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue({ message_id: 500 }),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    api: {
      sendChatAction: vi.fn().mockResolvedValue(undefined),
      editMessageText: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 600 }),
    } as unknown as Context["api"],
  } as unknown as Context;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("context control callback handler", () => {
  beforeEach(() => {
    mocked.getCurrentSession.mockReturnValue(TEST_SESSION);
    mocked.getStoredModel.mockReturnValue(TEST_MODEL);
    mocked.summarizeMock.mockResolvedValue({ error: null });
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.clearActiveInlineMenu.mockImplementation(() => {});
  });

  it("returns false when data is not compact:confirm", async () => {
    const ctx = createContextControlContext("compact:cancel", 100);
    const result = await handleCompactConfirm(ctx);

    expect(result).toBe(false);
  });

  it("handles inactive menu and returns true", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createContextControlContext("compact:confirm", 100);
    const result = await handleCompactConfirm(ctx);

    expect(result).toBe(true);
    expect(mocked.getCurrentSession).not.toHaveBeenCalled();
  });

  it("handles missing session gracefully", async () => {
    mocked.getCurrentSession.mockReturnValue(null);

    const ctx = createContextControlContext("compact:confirm", 100);
    const result = await handleCompactConfirm(ctx);

    expect(result).toBe(true);
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("context_session_missing");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("context.callback_session_not_found"),
    });
    expect(ctx.reply).toHaveBeenCalledWith(t("context.no_active_session"));
    expect(ctx.deleteMessage).toHaveBeenCalled();
  });

  it("successfully compacts session with progress and success messages", async () => {
    const ctx = createContextControlContext("compact:confirm", 100);
    const result = await handleCompactConfirm(ctx);

    expect(result).toBe(true);

    // Initial answer and cleanup
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("context.callback_compacting"),
    });
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("context_compact_confirmed");
    expect(ctx.deleteMessage).toHaveBeenCalled();

    // Progress message sent
    expect(ctx.reply).toHaveBeenCalledWith(t("context.progress"));

    // Typing indicator shown
    expect(ctx.api.sendChatAction).toHaveBeenCalledWith(123, "typing");

    // Summarize API called with correct params
    expect(mocked.summarizeMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: "/test/dir",
      providerID: "test-provider",
      modelID: "test-model",
    });

    // Wait for async success handler
    await flushMicrotasks();

    expect(ctx.api.editMessageText).toHaveBeenCalledWith(123, 500, t("context.success"));
  });

  it("handles summarize API error with error message", async () => {
    mocked.summarizeMock.mockResolvedValue({ error: new Error("API error") });

    const ctx = createContextControlContext("compact:confirm", 100);
    const result = await handleCompactConfirm(ctx);
    await flushMicrotasks();

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[ContextHandler] Compact failed:",
      expect.any(Error),
    );
    expect(ctx.api.editMessageText).toHaveBeenCalledWith(123, 500, t("context.error"));
  });

  it("handles exception during compact", async () => {
    const testError = new Error("unexpected error");
    mocked.summarizeMock.mockRejectedValue(testError);

    const ctx = createContextControlContext("compact:confirm", 100);
    const result = await handleCompactConfirm(ctx);
    await flushMicrotasks();

    expect(result).toBe(false);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[ContextHandler] Compact exception:",
      testError,
    );
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("context_compact_error");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("callback.processing_error"),
    });
    expect(ctx.reply).toHaveBeenCalledWith(t("context.error"));
    expect(ctx.deleteMessage).toHaveBeenCalled();
  });
});
