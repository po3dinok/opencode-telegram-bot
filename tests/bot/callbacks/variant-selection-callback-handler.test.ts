import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, Keyboard } from "grammy";
import type { ModelInfo } from "../../../src/app/types/model.js";
import type { ContextInfo } from "../../../src/bot/keyboards/keyboard-types.js";
import { handleVariantSelect } from "../../../src/bot/callbacks/variant-selection-callback-handler.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getStoredAgent: vi.fn<() => string>(),
  resolveProjectAgent: vi.fn<() => Promise<string>>(),
  getStoredModel: vi.fn<() => ModelInfo>(),
  setCurrentVariant: vi.fn(),
  formatVariantForButton: vi.fn<(variantId: string) => string>(),
  formatVariantForDisplay: vi.fn<(variantId: string) => string>(),
  keyboardManager: {
    initialize: vi.fn(),
    updateModel: vi.fn(),
    updateVariant: vi.fn(),
    updateAgent: vi.fn(),
    updateContext: vi.fn(),
  },
  pinnedMessageManager: {
    getContextLimit: vi.fn<() => number>(),
    refreshContextLimit: vi.fn<() => Promise<void>>(),
    getContextInfo: vi.fn<() => ContextInfo | null>(),
  },
  clearActiveInlineMenu: vi.fn(),
  ensureActiveInlineMenu: vi.fn<() => Promise<boolean>>(),
  createMainKeyboard: vi.fn<() => Keyboard>(),
}));

vi.mock("../../../src/app/services/agent-selection-service.js", () => ({
  getStoredAgent: mocked.getStoredAgent,
  resolveProjectAgent: mocked.resolveProjectAgent,
}));

vi.mock("../../../src/app/services/model-selection-service.js", () => ({
  getStoredModel: mocked.getStoredModel,
}));

vi.mock("../../../src/app/services/variant-selection-service.js", () => ({
  setCurrentVariant: mocked.setCurrentVariant,
  formatVariantForButton: mocked.formatVariantForButton,
  formatVariantForDisplay: mocked.formatVariantForDisplay,
}));

vi.mock("../../../src/bot/keyboards/keyboard-manager.js", () => ({
  keyboardManager: mocked.keyboardManager,
}));

vi.mock("../../../src/bot/pinned/pinned-message-manager.js", () => ({
  pinnedMessageManager: mocked.pinnedMessageManager,
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  clearActiveInlineMenu: mocked.clearActiveInlineMenu,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
}));

vi.mock("../../../src/bot/keyboards/main-reply-keyboard.js", () => ({
  createMainKeyboard: mocked.createMainKeyboard,
}));

function createCallbackContext(data: string, messageId: number): Context {
  return {
    chat: { id: 123 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    api: {} as Context["api"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

const MOCK_MODEL: ModelInfo = {
  providerID: "test-provider",
  modelID: "test-model",
  variant: "default",
};

const MOCK_UPDATED_MODEL: ModelInfo = {
  providerID: "test-provider",
  modelID: "test-model",
  variant: "high",
};

const MOCK_CONTEXT_INFO: ContextInfo = {
  tokensUsed: 1500,
  tokensLimit: 128000,
};

describe("bot variant selection callback handler", () => {
  beforeEach(() => {
    mocked.getStoredAgent.mockReset();
    mocked.resolveProjectAgent.mockReset();
    mocked.getStoredModel.mockReset();
    mocked.setCurrentVariant.mockReset();
    mocked.formatVariantForButton.mockReset();
    mocked.formatVariantForDisplay.mockReset();
    mocked.keyboardManager.initialize.mockReset();
    mocked.keyboardManager.updateModel.mockReset();
    mocked.keyboardManager.updateVariant.mockReset();
    mocked.keyboardManager.updateAgent.mockReset();
    mocked.keyboardManager.updateContext.mockReset();
    mocked.pinnedMessageManager.getContextLimit.mockReset();
    mocked.pinnedMessageManager.refreshContextLimit.mockReset();
    mocked.pinnedMessageManager.getContextInfo.mockReset();
    mocked.clearActiveInlineMenu.mockReset();
    mocked.ensureActiveInlineMenu.mockReset();
    mocked.createMainKeyboard.mockReset();
  });

  it("returns false when callback data does not start with variant:", async () => {
    const ctx = createCallbackContext("agent:build", 100);

    const result = await handleVariantSelect(ctx);

    expect(result).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles inactive menu (ensureActiveInlineMenu returns false)", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createCallbackContext("variant:high", 100);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.setCurrentVariant).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles error when model is not selected", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.getStoredModel.mockReturnValue({
      providerID: "",
      modelID: "",
      variant: "default",
    });

    const ctx = createCallbackContext("variant:high", 100);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(false);
    expect(mocked.setCurrentVariant).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("variant.model_not_selected_callback"),
    });
  });

  it("successfully selects variant, updates keyboard, and sends confirmation", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(MOCK_CONTEXT_INFO);
    mocked.getStoredModel
      .mockReturnValueOnce(MOCK_MODEL) // first call: check providerID/modelID
      .mockReturnValueOnce(MOCK_UPDATED_MODEL); // second call: get updated model
    mocked.resolveProjectAgent.mockResolvedValue("build");
    mocked.formatVariantForButton.mockReturnValue("💡 High");
    mocked.formatVariantForDisplay.mockReturnValue("High");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("variant:high", 200);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(true);

    // Menu validation
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "variant");

    // Keyboard initialized
    expect(mocked.keyboardManager.initialize).toHaveBeenCalledWith(ctx.api, 123);

    // Context limit check
    expect(mocked.pinnedMessageManager.getContextLimit).toHaveBeenCalled();

    // Variant selection
    expect(mocked.setCurrentVariant).toHaveBeenCalledWith("high");

    // Keyboard state updated
    expect(mocked.keyboardManager.updateModel).toHaveBeenCalledWith(MOCK_UPDATED_MODEL);
    expect(mocked.keyboardManager.updateVariant).toHaveBeenCalledWith("high");
    expect(mocked.keyboardManager.updateContext).toHaveBeenCalledWith(
      MOCK_CONTEXT_INFO.tokensUsed,
      MOCK_CONTEXT_INFO.tokensLimit,
    );

    // Agent resolved
    expect(mocked.resolveProjectAgent).toHaveBeenCalled();
    expect(mocked.keyboardManager.updateAgent).toHaveBeenCalledWith("build");

    // Reply keyboard created
    expect(mocked.formatVariantForButton).toHaveBeenCalledWith("high");
    expect(mocked.formatVariantForDisplay).toHaveBeenCalledWith("high");
    expect(mocked.createMainKeyboard).toHaveBeenCalled();

    // Inline menu cleared
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("variant_selected");

    // Confirmation
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("variant.changed_callback", { name: "High" }),
    });
    expect(ctx.reply).toHaveBeenCalledWith(
      t("variant.changed_message", { name: "High" }),
      { reply_markup: {} },
    );

    // Menu message deleted
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("handles contextInfo null by building from context limit", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(64000);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(null);
    mocked.getStoredModel
      .mockReturnValueOnce(MOCK_MODEL)
      .mockReturnValueOnce(MOCK_UPDATED_MODEL);
    mocked.resolveProjectAgent.mockResolvedValue("plan");
    mocked.formatVariantForButton.mockReturnValue("💡 Default");
    mocked.formatVariantForDisplay.mockReturnValue("Default");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("variant:default", 300);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(true);

    // Should create fallback context info from limit
    expect(mocked.keyboardManager.updateContext).toHaveBeenCalledWith(0, 64000);
  });

  it("handles contextInfo null when context limit is 0", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(null);
    mocked.getStoredModel
      .mockReturnValueOnce(MOCK_MODEL)
      .mockReturnValueOnce(MOCK_UPDATED_MODEL);
    mocked.resolveProjectAgent.mockResolvedValue("build");
    mocked.formatVariantForButton.mockReturnValue("💡 High");
    mocked.formatVariantForDisplay.mockReturnValue("High");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("variant:high", 400);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(true);

    // Should NOT call updateContext when limit is 0 and no context info
    expect(mocked.keyboardManager.updateContext).not.toHaveBeenCalled();
  });

  it("handles error gracefully with logging and error callback", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.setCurrentVariant.mockImplementation(() => {
      throw new Error("Variant selection failed");
    });

    const ctx = createCallbackContext("variant:high", 200);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(false);
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("variant_select_error");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("variant.change_error_callback"),
    });
  });

  it("refreshes context limit when getContextLimit returns 0", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    mocked.pinnedMessageManager.refreshContextLimit.mockResolvedValue(undefined);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(MOCK_CONTEXT_INFO);
    mocked.getStoredModel
      .mockReturnValueOnce(MOCK_MODEL)
      .mockReturnValueOnce(MOCK_UPDATED_MODEL);
    mocked.resolveProjectAgent.mockResolvedValue("build");
    mocked.formatVariantForButton.mockReturnValue("💡 High");
    mocked.formatVariantForDisplay.mockReturnValue("High");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("variant:high", 500);
    const result = await handleVariantSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.pinnedMessageManager.refreshContextLimit).toHaveBeenCalledTimes(1);
    expect(mocked.setCurrentVariant).toHaveBeenCalledWith("high");
  });
});
