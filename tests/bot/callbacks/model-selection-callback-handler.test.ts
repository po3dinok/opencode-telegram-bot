import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { InlineKeyboard } from "grammy/types";

// Constants matching the source file values
const MODEL_SEARCH_CALLBACK = "model:search";
const MODEL_SEARCH_AGAIN_CALLBACK = "model:search:again";
const MODEL_SEARCH_CANCEL_CALLBACK = "model:search:cancel";
const MODEL_LIST_CALLBACK_PREFIX = "model:list:";

const mocked = vi.hoisted(() => ({
  // interaction-manager
  interactionManager: {
    getSnapshot: vi.fn(),
    start: vi.fn(),
    clear: vi.fn(),
    transition: vi.fn(),
  },
  // model-selection-service
  selectModel: vi.fn(),
  searchModels: vi.fn(),
  // agent-selection-service
  resolveProjectAgent: vi.fn(),
  getStoredAgent: vi.fn(),
  // keyboard-manager singleton
  keyboardManager: {
    initialize: vi.fn(),
    updateModel: vi.fn(),
    updateAgent: vi.fn(),
    updateContext: vi.fn(),
    getContextInfo: vi.fn(),
    getContextLimit: vi.fn(),
  },
  // pinned-message-manager singleton
  pinnedMessageManager: {
    refreshContextLimit: vi.fn(),
    getContextInfo: vi.fn(),
    getContextLimit: vi.fn(),
  },
  // main-reply-keyboard
  createMainKeyboard: vi.fn(),
  // variant-selection-service
  formatVariantForButton: vi.fn(
    (_variant: string) => "💡 Default",
  ),
  // inline-menu
  ensureActiveInlineMenu: vi.fn(),
  clearActiveInlineMenu: vi.fn(),
  // i18n
  t: vi.fn((key: string, _params?: Record<string, unknown>) => key),
  // logger
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// Mock interaction-manager module
vi.mock("../../../src/app/managers/interaction-manager.js", () => ({
  interactionManager: mocked.interactionManager,
}));

// Mock model-selection-service
vi.mock("../../../src/app/services/model-selection-service.js", () => ({
  selectModel: mocked.selectModel,
  searchModels: mocked.searchModels,
}));

// Mock agent-selection-service
vi.mock("../../../src/app/services/agent-selection-service.js", () => ({
  resolveProjectAgent: mocked.resolveProjectAgent,
  getStoredAgent: mocked.getStoredAgent,
}));

// Mock keyboard-manager (singleton)
vi.mock("../../../src/bot/keyboards/keyboard-manager.js", () => ({
  keyboardManager: mocked.keyboardManager,
}));

// Mock pinned-message-manager (singleton)
vi.mock("../../../src/bot/pinned/pinned-message-manager.js", () => ({
  pinnedMessageManager: mocked.pinnedMessageManager,
}));

// Mock main-reply-keyboard
vi.mock("../../../src/bot/keyboards/main-reply-keyboard.js", () => ({
  createMainKeyboard: mocked.createMainKeyboard,
}));

// Mock variant-selection-service
vi.mock("../../../src/app/services/variant-selection-service.js", () => ({
  formatVariantForButton: mocked.formatVariantForButton,
}));

// Mock inline-menu
vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
  clearActiveInlineMenu: mocked.clearActiveInlineMenu,
}));

// Mock i18n
vi.mock("../../../src/i18n/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/i18n/index.js")>()),
  t: mocked.t,
}));

// Mock logger
vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

// Import the handler functions AFTER all mocks are set up
import {
  handleModelSelect,
  handleModelSearchCallback,
  handleModelSearchResults,
} from "../../../src/bot/callbacks/model-selection-callback-handler.js";

// ---------- Helper factories ----------

function createModelCallbackContext(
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
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    } as unknown as Context["api"],
  } as unknown as Context;
}

function makeModelListStateSnapshot(
  favorites: Array<{ providerID: string; modelID: string }>,
  recent: Array<{ providerID: string; modelID: string }>,
) {
  return {
    kind: "inline",
    expectedInput: "callback",
    metadata: {
      menuKind: "model",
      messageId: 100,
      modelLists: { favorites, recent },
    },
  };
}

function makeModelSearchResultsState(
  models: Array<{ providerID: string; modelID: string }>,
  messageId: number = 200,
) {
  return {
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "model-search",
      stage: "results",
      messageId,
      models,
    },
  };
}

// ---------- describe: handleModelSelect ----------

describe("handleModelSelect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: ensureActiveInlineMenu returns true for most tests
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
    // Default: resolveProjectAgent / getStoredAgent
    mocked.resolveProjectAgent.mockResolvedValue("build");
    mocked.getStoredAgent.mockReturnValue("build");
    // Default: pinnedMessageManager
    mocked.pinnedMessageManager.refreshContextLimit.mockResolvedValue(undefined);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(null);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    // Default: createMainKeyboard returns empty keyboard
    mocked.createMainKeyboard.mockReturnValue({} as never);
  });

  it("returns false when data is null", async () => {
    const ctx = createModelCallbackContext(undefined);
    const result = await handleModelSelect(ctx);
    expect(result).toBe(false);
  });

  it("returns false when data does not start with model:", async () => {
    const ctx = createModelCallbackContext("other:callback");
    const result = await handleModelSelect(ctx);
    expect(result).toBe(false);
  });

  it("skips search callbacks and returns false", async () => {
    const ctx = createModelCallbackContext(MODEL_SEARCH_CALLBACK);
    const result = await handleModelSelect(ctx);
    expect(result).toBe(false);

    const ctxAgain = createModelCallbackContext(MODEL_SEARCH_AGAIN_CALLBACK);
    expect(await handleModelSelect(ctxAgain)).toBe(false);

    const ctxCancel = createModelCallbackContext(MODEL_SEARCH_CANCEL_CALLBACK);
    expect(await handleModelSelect(ctxCancel)).toBe(false);
  });

  it("handles inactive menu", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);
    const ctx = createModelCallbackContext("model:some:model");
    const result = await handleModelSelect(ctx);
    expect(result).toBe(true);
  });

  it("resolves model from list callback and applies selection", async () => {
    const favorites = [
      { providerID: "openai", modelID: "gpt-4" },
    ];
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelListStateSnapshot(favorites, []),
    );

    const ctx = createModelCallbackContext(
      `${MODEL_LIST_CALLBACK_PREFIX}favorites:0`,
      100,
    );
    const result = await handleModelSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("model_selected");
    expect(mocked.keyboardManager.initialize).toHaveBeenCalledWith(ctx.api, 777);
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "openai",
      modelID: "gpt-4",
      variant: "default",
    });
    expect(mocked.keyboardManager.updateModel).toHaveBeenCalled();
    expect(mocked.pinnedMessageManager.refreshContextLimit).toHaveBeenCalledOnce();
    expect(mocked.resolveProjectAgent).toHaveBeenCalled();
    expect(mocked.keyboardManager.updateAgent).toHaveBeenCalled();
    expect(mocked.createMainKeyboard).toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalled();
    expect(ctx.deleteMessage).toHaveBeenCalled();
  });

  it("resolves model from recent list callback", async () => {
    const recent = [
      { providerID: "anthropic", modelID: "claude-3" },
    ];
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelListStateSnapshot([], recent),
    );

    const ctx = createModelCallbackContext(
      `${MODEL_LIST_CALLBACK_PREFIX}recent:0`,
      100,
    );
    const result = await handleModelSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "anthropic",
      modelID: "claude-3",
      variant: "default",
    });
  });

  it("handles legacy callback format", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelListStateSnapshot([], []),
    );

    const ctx = createModelCallbackContext(
      "model:openai:gpt-4-turbo",
      100,
    );
    const result = await handleModelSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "openai",
      modelID: "gpt-4-turbo",
      variant: "default",
    });
  });

  it("handles invalid callback data gracefully", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelListStateSnapshot([], []),
    );

    const ctx = createModelCallbackContext("model:invalid", 100);
    const result = await handleModelSelect(ctx);

    expect(result).toBe(true);
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[ModelHandler] Invalid callback data format: model:invalid",
    );
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith(
      "model_select_invalid_callback",
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(mocked.selectModel).not.toHaveBeenCalled();
  });

  it("handles error during model selection", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelListStateSnapshot(
        [{ providerID: "openai", modelID: "gpt-4" }],
        [],
      ),
    );

    // Make applyModelSelectionAndNotify throw
    mocked.pinnedMessageManager.refreshContextLimit.mockRejectedValue(
      new Error("network error"),
    );

    const ctx = createModelCallbackContext(
      `${MODEL_LIST_CALLBACK_PREFIX}favorites:0`,
      100,
    );
    const result = await handleModelSelect(ctx);

    expect(result).toBe(false);
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith(
      "model_select_error",
    );
    expect(mocked.logger.error).toHaveBeenCalledWith(
      "[ModelHandler] Error handling model select:",
      expect.any(Error),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
  });
});

// ---------- describe: handleModelSearchCallback ----------

describe("handleModelSearchCallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);
  });

  it("returns false when data is null", async () => {
    const ctx = createModelCallbackContext(undefined);
    const result = await handleModelSearchCallback(ctx);
    expect(result).toBe(false);
  });

  it("returns false when data !== MODEL_SEARCH_CALLBACK", async () => {
    const ctx = createModelCallbackContext("model:other");
    const result = await handleModelSearchCallback(ctx);
    expect(result).toBe(false);
  });

  it("handles inactive menu", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);
    const ctx = createModelCallbackContext(MODEL_SEARCH_CALLBACK);
    const result = await handleModelSearchCallback(ctx);
    expect(result).toBe(true);
  });

  it("successfully starts search flow", async () => {
    const ctx = createModelCallbackContext(MODEL_SEARCH_CALLBACK, 100);
    const result = await handleModelSearchCallback(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledOnce();
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
    expect(mocked.interactionManager.start).toHaveBeenCalledWith({
      kind: "custom",
      expectedInput: "text",
      metadata: {
        flow: "model-search",
        stage: "input",
      },
    });
    expect(ctx.reply).toHaveBeenCalledWith("model.search.prompt");
  });
});

// ---------- describe: handleModelSearchResults ----------

describe("handleModelSearchResults", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default mocks for applyModelSelectionAndNotify
    mocked.resolveProjectAgent.mockResolvedValue("build");
    mocked.getStoredAgent.mockReturnValue("build");
    mocked.pinnedMessageManager.refreshContextLimit.mockResolvedValue(undefined);
    mocked.pinnedMessageManager.getContextInfo.mockReturnValue(null);
    mocked.pinnedMessageManager.getContextLimit.mockReturnValue(0);
    mocked.createMainKeyboard.mockReturnValue({} as never);
  });

  it("returns false when data is null", async () => {
    const ctx = createModelCallbackContext(undefined);
    const result = await handleModelSearchResults(ctx);
    expect(result).toBe(false);
  });

  it("returns false when metadata stage is not 'results'", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue({
      kind: "custom",
      expectedInput: "text",
      metadata: {
        flow: "model-search",
        stage: "input",
      },
    });
    const ctx = createModelCallbackContext("model:result:0");
    const result = await handleModelSearchResults(ctx);
    expect(result).toBe(false);
  });

  it("handles message ID mismatch (stale callback)", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(
        [{ providerID: "openai", modelID: "gpt-4" }],
        200,
      ),
    );

    // callback message_id is 100, state expects 200
    const ctx = createModelCallbackContext("model:result:0", 100);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "inline.inactive_callback",
      show_alert: true,
    });
  });

  it("handles cancel action", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(
        [{ providerID: "openai", modelID: "gpt-4" }],
        200,
      ),
    );

    const ctx = createModelCallbackContext(MODEL_SEARCH_CANCEL_CALLBACK, 200);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(mocked.interactionManager.clear).toHaveBeenCalledWith(
      "model_search_cancelled",
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "inline.cancelled_callback",
    });
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
  });

  it("handles search again action", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(
        [{ providerID: "openai", modelID: "gpt-4" }],
        200,
      ),
    );

    const ctx = createModelCallbackContext(MODEL_SEARCH_AGAIN_CALLBACK, 200);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(ctx.deleteMessage).toHaveBeenCalledOnce();
    expect(mocked.interactionManager.start).toHaveBeenCalledWith({
      kind: "custom",
      expectedInput: "text",
      metadata: {
        flow: "model-search",
        stage: "input",
      },
    });
    expect(ctx.reply).toHaveBeenCalledWith("model.search.prompt");
  });

  it("handles valid model selection from results", async () => {
    const models = [
      { providerID: "openai", modelID: "gpt-4" },
      { providerID: "anthropic", modelID: "claude-3" },
    ];
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(models, 200),
    );

    const ctx = createModelCallbackContext("model:result:0", 200);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(mocked.interactionManager.clear).toHaveBeenCalledWith(
      "model_search_selected",
    );
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "openai",
      modelID: "gpt-4",
      variant: "default",
    });
    expect(mocked.keyboardManager.initialize).toHaveBeenCalledWith(ctx.api, 777);
  });

  it("handles selection of second result index", async () => {
    const models = [
      { providerID: "openai", modelID: "gpt-4" },
      { providerID: "anthropic", modelID: "claude-3" },
    ];
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(models, 200),
    );

    const ctx = createModelCallbackContext("model:result:1", 200);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "anthropic",
      modelID: "claude-3",
      variant: "default",
    });
  });

  it("handles invalid result index", async () => {
    const models = [{ providerID: "openai", modelID: "gpt-4" }];
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState(models, 200),
    );

    // Index 5 exceeds the models array length
    const ctx = createModelCallbackContext("model:result:5", 200);
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: "model.change_error_callback",
    });
    expect(mocked.selectModel).not.toHaveBeenCalled();
  });

  it("handles legacy fallback callback in search results", async () => {
    mocked.interactionManager.getSnapshot.mockReturnValue(
      makeModelSearchResultsState([], 200),
    );

    // Legacy format: "model:provider:id" without search result prefix
    const ctx = createModelCallbackContext(
      "model:openai:gpt-4-turbo",
      200,
    );
    const result = await handleModelSearchResults(ctx);

    expect(result).toBe(true);
    expect(mocked.selectModel).toHaveBeenCalledWith({
      providerID: "openai",
      modelID: "gpt-4-turbo",
      variant: "default",
    });
  });
});
