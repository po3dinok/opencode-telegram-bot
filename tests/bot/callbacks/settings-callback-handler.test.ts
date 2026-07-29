import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, InlineKeyboard } from "grammy";
import { handleSettingsCallback } from "../../../src/bot/callbacks/settings-callback-handler.js";
import { t } from "../../../src/i18n/index.js";
import {
  SETTINGS_ASSISTANT_FOOTER_CALLBACK,
  SETTINGS_CALLBACK_PREFIX,
  SETTINGS_COMPACT_OUTPUT_CALLBACK,
  SETTINGS_DIFF_FILES_CALLBACK,
  SETTINGS_RESPONSE_STREAMING_CALLBACK,
  SETTINGS_THINKING_CONTENT_CALLBACK,
  SETTINGS_TTS_CALLBACK,
} from "../../../src/bot/menus/settings-menu.js";

const mocked = vi.hoisted(() => ({
  getCompactOutputMode: vi.fn(),
  setCompactOutputMode: vi.fn(),
  getShowThinkingContent: vi.fn(),
  setShowThinkingContent: vi.fn(),
  getResponseStreamingMode: vi.fn(),
  setResponseStreamingMode: vi.fn(),
  getSendDiffFileAttachments: vi.fn(),
  setSendDiffFileAttachments: vi.fn(),
  getShowAssistantRunFooter: vi.fn(),
  setShowAssistantRunFooter: vi.fn(),
  getTtsMode: vi.fn(),
  setTtsMode: vi.fn(),
  buildSettingsMenuView: vi.fn(),
  ensureActiveInlineMenu: vi.fn(),
  appendInlineMenuCancelButton: vi.fn(),
  isTtsConfigured: vi.fn(),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCompactOutputMode: mocked.getCompactOutputMode,
  setCompactOutputMode: mocked.setCompactOutputMode,
  getShowThinkingContent: mocked.getShowThinkingContent,
  setShowThinkingContent: mocked.setShowThinkingContent,
  getResponseStreamingMode: mocked.getResponseStreamingMode,
  setResponseStreamingMode: mocked.setResponseStreamingMode,
  getSendDiffFileAttachments: mocked.getSendDiffFileAttachments,
  setSendDiffFileAttachments: mocked.setSendDiffFileAttachments,
  getShowAssistantRunFooter: mocked.getShowAssistantRunFooter,
  setShowAssistantRunFooter: mocked.setShowAssistantRunFooter,
  getTtsMode: mocked.getTtsMode,
  setTtsMode: mocked.setTtsMode,
}));

vi.mock("../../../src/bot/menus/settings-menu.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/bot/menus/settings-menu.js")>()),
  buildSettingsMenuView: mocked.buildSettingsMenuView,
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  appendInlineMenuCancelButton: mocked.appendInlineMenuCancelButton,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
}));

vi.mock("../../../src/app/services/tts-service.js", () => ({
  isTtsConfigured: mocked.isTtsConfigured,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

function createSettingsCallbackContext(data: string, messageId: number): Context {
  return {
    chat: { id: 123 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    api: {} as Context["api"],
  } as unknown as Context;
}

describe("settings callback handler", () => {
  beforeEach(() => {
    mocked.buildSettingsMenuView.mockReturnValue({
      text: "Settings menu",
      keyboard: { inline_keyboard: [] } as unknown as InlineKeyboard,
    });
    mocked.appendInlineMenuCancelButton.mockImplementation(
      (keyboard: InlineKeyboard) => keyboard,
    );
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.isTtsConfigured.mockReturnValue(true);
    mocked.getTtsMode.mockReturnValue("off");
    mocked.getCompactOutputMode.mockReturnValue(false);
    mocked.getShowThinkingContent.mockReturnValue(true);
    mocked.getResponseStreamingMode.mockReturnValue("edit");
    mocked.getSendDiffFileAttachments.mockReturnValue(true);
    mocked.getShowAssistantRunFooter.mockReturnValue(false);
  });

  it("returns false when data does not start with SETTINGS_CALLBACK_PREFIX", async () => {
    const ctx = createSettingsCallbackContext("other:data", 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(false);
  });

  it("handles inactive menu and returns true", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createSettingsCallbackContext(SETTINGS_COMPACT_OUTPUT_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setCompactOutputMode).not.toHaveBeenCalled();
  });

  it("toggles compact output setting and updates message", async () => {
    mocked.getCompactOutputMode.mockReturnValue(false);

    const ctx = createSettingsCallbackContext(SETTINGS_COMPACT_OUTPUT_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setCompactOutputMode).toHaveBeenCalledWith(true);
    expect(mocked.buildSettingsMenuView).toHaveBeenCalledOnce();
    expect(mocked.appendInlineMenuCancelButton).toHaveBeenCalledOnce();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("settings.saved") });
    expect(ctx.editMessageText).toHaveBeenCalledWith("Settings menu", {
      reply_markup: expect.anything(),
    });
  });

  it("toggles thinking content setting and updates message", async () => {
    mocked.getShowThinkingContent.mockReturnValue(false);

    const ctx = createSettingsCallbackContext(SETTINGS_THINKING_CONTENT_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setShowThinkingContent).toHaveBeenCalledWith(true);
    expect(mocked.buildSettingsMenuView).toHaveBeenCalledOnce();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("settings.saved") });
  });

  it("toggles response streaming mode between edit and draft", async () => {
    mocked.getResponseStreamingMode.mockReturnValue("edit");

    const ctx = createSettingsCallbackContext(SETTINGS_RESPONSE_STREAMING_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setResponseStreamingMode).toHaveBeenCalledWith("draft");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("settings.saved") });
  });

  it("toggles diff files setting and updates message", async () => {
    mocked.getSendDiffFileAttachments.mockReturnValue(false);

    const ctx = createSettingsCallbackContext(SETTINGS_DIFF_FILES_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setSendDiffFileAttachments).toHaveBeenCalledWith(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("settings.saved") });
  });

  it("toggles assistant footer setting and updates message", async () => {
    mocked.getShowAssistantRunFooter.mockReturnValue(true);

    const ctx = createSettingsCallbackContext(SETTINGS_ASSISTANT_FOOTER_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setShowAssistantRunFooter).toHaveBeenCalledWith(false);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("settings.saved") });
  });

  it("cycles TTS from off to all and saves when configured", async () => {
    mocked.getTtsMode.mockReturnValue("off");

    const ctx = createSettingsCallbackContext(SETTINGS_TTS_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setTtsMode).toHaveBeenCalledWith("all");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.all") });
  });

  it("cycles TTS from all to auto when configured", async () => {
    mocked.getTtsMode.mockReturnValue("all");

    const ctx = createSettingsCallbackContext(SETTINGS_TTS_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setTtsMode).toHaveBeenCalledWith("auto");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.auto") });
  });

  it("cycles TTS from auto back to off without checking configuration", async () => {
    mocked.getTtsMode.mockReturnValue("auto");
    // When cycling back to "off", isTtsConfigured should not be called
    // because the check only runs when nextMode !== "off"

    const ctx = createSettingsCallbackContext(SETTINGS_TTS_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setTtsMode).toHaveBeenCalledWith("off");
    expect(mocked.isTtsConfigured).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("tts.off") });
  });

  it("shows alert when TTS is not configured and mode is not off", async () => {
    mocked.getTtsMode.mockReturnValue("off");
    mocked.isTtsConfigured.mockReturnValue(false);

    const ctx = createSettingsCallbackContext(SETTINGS_TTS_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.setTtsMode).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("tts.not_configured"),
      show_alert: true,
    });
  });

  it("handles error gracefully", async () => {
    const testError = new Error("test error");
    mocked.buildSettingsMenuView.mockImplementation(() => {
      throw testError;
    });

    const ctx = createSettingsCallbackContext(SETTINGS_COMPACT_OUTPUT_CALLBACK, 100);
    const result = await handleSettingsCallback(ctx);

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[Settings] Error handling settings callback:",
      testError,
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("callback.processing_error"),
    });
  });
});
