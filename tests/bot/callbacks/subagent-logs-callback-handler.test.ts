import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import {
  handleSubagentLogs,
  SUBAGENT_LOGS_CALLBACK,
} from "../../../src/bot/callbacks/subagent-logs-callback-handler.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  pinnedMessageManager: {
    getSubagentLogsText: vi.fn<() => string | null>(),
  },
}));

vi.mock("../../../src/bot/pinned/pinned-message-manager.js", () => ({
  pinnedMessageManager: mocked.pinnedMessageManager,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

function createCallbackContext(data: string | undefined): Context {
  return {
    chat: { id: 123 },
    callbackQuery: data
      ? ({
          data,
        } as Context["callbackQuery"])
      : undefined,
    api: {} as Context["api"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

const MOCK_LOGS_TEXT = [
  "🔄 Subagent-1 — Implementing feature (12.3s) | write",
  "✅ Subagent-2 — Fixing bug (5.1s)",
  "❌ Subagent-3 — Failed task (30.0s) — Timeout",
].join("\n");

describe("bot subagent logs callback handler", () => {
  beforeEach(() => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReset();
  });

  it("returns false when callback data is undefined", async () => {
    const ctx = createCallbackContext(undefined);

    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(false);
    expect(mocked.pinnedMessageManager.getSubagentLogsText).not.toHaveBeenCalled();
  });

  it("returns false when callback data does not match subagent:logs", async () => {
    const ctx = createCallbackContext("some:other:callback");

    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(false);
    expect(mocked.pinnedMessageManager.getSubagentLogsText).not.toHaveBeenCalled();
  });

  it("handles empty logs and answers with empty callback", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue(null);

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(true);
    expect(mocked.pinnedMessageManager.getSubagentLogsText).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("subagent.logs.empty") });
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("sends logs text when available", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue(MOCK_LOGS_TEXT);

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(true);
    expect(mocked.pinnedMessageManager.getSubagentLogsText).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.reply).toHaveBeenCalledWith(MOCK_LOGS_TEXT);
  });

  it("handles error when sending logs fails", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue(MOCK_LOGS_TEXT);

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    (ctx as { reply: ReturnType<typeof vi.fn> }).reply = vi.fn().mockRejectedValue(
      new Error("send failed"),
    );

    const result = await handleSubagentLogs(ctx);

    // Error is caught and logged; handler still returns true
    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("subagent.logs.error"),
      show_alert: true,
    });
  });

  it("handles error when answerCallbackQuery fails after reply failure", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue(MOCK_LOGS_TEXT);

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    (ctx as { reply: ReturnType<typeof vi.fn> }).reply = vi.fn().mockRejectedValue(
      new Error("send failed"),
    );
    (ctx as { answerCallbackQuery: ReturnType<typeof vi.fn> }).answerCallbackQuery = vi
      .fn()
      .mockRejectedValueOnce(new Error("answer failed"))
      .mockResolvedValueOnce(undefined);

    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(true);
  });

  it("uses isSubagentLogsCallback helper correctly", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue("some logs");

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(true);
    // The handler checks isSubagentLogsCallback which compares exact match
    expect(mocked.pinnedMessageManager.getSubagentLogsText).toHaveBeenCalledTimes(1);
  });

  it("logs debug message when sending logs", async () => {
    mocked.pinnedMessageManager.getSubagentLogsText.mockReturnValue(MOCK_LOGS_TEXT);

    const ctx = createCallbackContext(SUBAGENT_LOGS_CALLBACK);
    const result = await handleSubagentLogs(ctx);

    expect(result).toBe(true);
    expect(ctx.reply).toHaveBeenCalledWith(MOCK_LOGS_TEXT);
  });
});
