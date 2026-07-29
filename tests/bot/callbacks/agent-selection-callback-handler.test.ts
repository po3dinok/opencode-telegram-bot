import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, Keyboard } from "grammy";
import type { ModelInfo } from "../../../src/app/types/model.js";
import type { ContextInfo } from "../../../src/bot/keyboards/keyboard-types.js";
import { handleAgentSelect } from "../../../src/bot/callbacks/agent-selection-callback-handler.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  selectAgent: vi.fn(),
  getStoredModel: vi.fn<() => ModelInfo>(),
  formatVariantForButton: vi.fn<(variantId: string) => string>(),
  getAgentDisplayName: vi.fn<(name: string) => string>(),
  keyboardManager: {
    initialize: vi.fn(),
    updateAgent: vi.fn(),
    updateModel: vi.fn(),
    updateContext: vi.fn(),
    getState: vi.fn(),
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
  selectAgent: mocked.selectAgent,
}));

vi.mock("../../../src/app/services/model-selection-service.js", () => ({
  getStoredModel: mocked.getStoredModel,
}));

vi.mock("../../../src/app/services/variant-selection-service.js", () => ({
  formatVariantForButton: mocked.formatVariantForButton,
}));

vi.mock("../../../src/app/types/agent.js", () => ({
  getAgentDisplayName: mocked.getAgentDisplayName,
  getAgentButtonLabel: vi.fn(),
  AGENT_EMOJI: {} as Record<string, string>,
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

const MOCK_CONTEXT_INFO: ContextInfo = {
  tokensUsed: 500,
  tokensLimit: 128000,
};

describe("bot agent selection callback handler", () => {
  beforeEach(() => {
    mocked.ensureActiveInlineMenu.mockReset();
    mocked.clearActiveInlineMenu.mockReset();
    mocked.selectAgent.mockReset();
    mocked.getStoredModel.mockReset();
    mocked.formatVariantForButton.mockReset();
    mocked.getAgentDisplayName.mockReset();
    mocked.keyboardManager.initialize.mockReset();
    mocked.keyboardManager.updateAgent.mockReset();
    mocked.keyboardManager.updateModel.mockReset();
    mocked.keyboardManager.updateContext.mockReset();
    mocked.keyboardManager.getState.mockReset();
    mocked.pinnedMessageManager.getContextLimit.mockReset();
    mocked.pinnedMessageManager.refreshContextLimit.mockReset();
    mocked.pinnedMessageManager.getContextInfo.mockReset();
    mocked.createMainKeyboard.mockReset();
  });

  it("returns false when callback data does not start with agent:", async () => {
    const ctx = createCallbackContext("variant:build", 100);

    const result = await handleAgentSelect(ctx);

    expect(result).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles inactive menu (ensureActiveInlineMenu returns false)", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);
    const ctx = createCallbackContext("agent:build", 100);

    const result = await handleAgentSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.selectAgent).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("successfully selects agent, sends confirmation, and deletes menu message", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(MOCK_CONTEXT_INFO);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.keyboardManager.getState.mockReturnValue({
      currentAgent: "build",
      currentModel: MOCK_MODEL,
      contextInfo: MOCK_CONTEXT_INFO,
      variantName: "💡 Default",
    });
    mocked.getAgentDisplayName.mockReturnValue("🛠️ Build");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("agent:build", 100);
    const result = await handleAgentSelect(ctx);

    expect(result).toBe(true);

    // Should have validated the menu
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "agent");

    // Agent selection
    expect(mocked.selectAgent).toHaveBeenCalledWith("build");

    // Keyboard manager state updates
    expect(mocked.keyboardManager.initialize).toHaveBeenCalledWith(ctx.api, 123);
    expect(mocked.keyboardManager.updateAgent).toHaveBeenCalledWith("build");
    expect(mocked.keyboardManager.updateModel).toHaveBeenCalledWith(MOCK_MODEL);
    expect(mocked.keyboardManager.updateContext).toHaveBeenCalledWith(
      MOCK_CONTEXT_INFO.tokensUsed,
      MOCK_CONTEXT_INFO.tokensLimit,
    );

    // Context info fetched
    expect(mocked.pinnedMessageManager.getContextLimit).toHaveBeenCalled();
    expect(mocked.pinnedMessageManager.getContextInfo).toHaveBeenCalled();

    // Reply keyboard created
    expect(mocked.getAgentDisplayName).toHaveBeenCalledWith("build");
    expect(mocked.createMainKeyboard).toHaveBeenCalled();

    // Inline menu cleared
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("agent_selected");

    // Confirmation sent
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("agent.changed_callback", { name: "🛠️ Build" }),
    });
    expect(ctx.reply).toHaveBeenCalledWith(
      t("agent.changed_message", { name: "🛠️ Build" }),
      { reply_markup: {} },
    );

    // Menu message deleted
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("refreshes context limit when getContextLimit returns 0", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    mocked.pinnedMessageManager.refreshContextLimit.mockResolvedValue(undefined);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(MOCK_CONTEXT_INFO);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.keyboardManager.getState.mockReturnValue({
      currentAgent: "plan",
      currentModel: MOCK_MODEL,
      contextInfo: MOCK_CONTEXT_INFO,
    });
    mocked.getAgentDisplayName.mockReturnValue("📋 Plan");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("agent:plan", 200);
    const result = await handleAgentSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.pinnedMessageManager.refreshContextLimit).toHaveBeenCalledTimes(1);
    expect(mocked.selectAgent).toHaveBeenCalledWith("plan");
  });

  it("falls back to formatVariantForButton when keyboard state has no variantName", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(null);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.keyboardManager.getState.mockReturnValue({
      currentAgent: "build",
      currentModel: MOCK_MODEL,
      contextInfo: null,
      // No variantName
    });
    mocked.formatVariantForButton.mockReturnValue("💡 Default");
    mocked.getAgentDisplayName.mockReturnValue("🛠️ Build");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("agent:build", 300);
    const result = await handleAgentSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.formatVariantForButton).toHaveBeenCalledWith("default");
    expect(mocked.keyboardManager.updateContext).not.toHaveBeenCalled();
  });

  it("handles error gracefully with logging and error callback", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.selectAgent.mockImplementation(() => {
      throw new Error("Agent selection failed");
    });

    const ctx = createCallbackContext("agent:build", 100);
    const result = await handleAgentSelect(ctx);

    expect(result).toBe(false);
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("agent_select_error");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("agent.change_error_callback"),
    });
  });

  it("handles missing chat gracefully (skips keyboard initialization)", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(128000);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(MOCK_CONTEXT_INFO);
    mocked.getStoredModel.mockReturnValue(MOCK_MODEL);
    mocked.keyboardManager.getState.mockReturnValue({
      currentAgent: "build",
      currentModel: MOCK_MODEL,
      contextInfo: MOCK_CONTEXT_INFO,
    });
    mocked.getAgentDisplayName.mockReturnValue("🛠️ Build");
    mocked.createMainKeyboard.mockReturnValue({} as Keyboard);

    const ctx = createCallbackContext("agent:build", 100);
    // Simulate missing chat — handler skips keyboardManager.initialize but continues
    (ctx as { chat?: unknown }).chat = undefined;

    const result = await handleAgentSelect(ctx);

    // Should still succeed; keyboardManager.initialize is simply skipped
    expect(result).toBe(true);
    expect(mocked.keyboardManager.initialize).not.toHaveBeenCalled();
    expect(mocked.selectAgent).toHaveBeenCalledWith("build");
  });
});
