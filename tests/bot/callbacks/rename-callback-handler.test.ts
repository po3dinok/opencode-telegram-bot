import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { handleRenameCancel } from "../../../src/bot/callbacks/rename-callback-handler.js";
import { renameManager } from "../../../src/app/managers/rename-manager.js";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { RENAME_CANCEL_CALLBACK } from "../../../src/bot/menus/rename-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: mocked.logger,
}));

function createRenameCallbackContext(data: string, messageId: number): Context {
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
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {} as Context["api"],
  } as unknown as Context;
}

describe("rename callback handler", () => {
  beforeEach(() => {
    renameManager.clear();
    interactionManager.clear("test_setup");
  });

  it("returns false when data is not RENAME_CANCEL_CALLBACK", async () => {
    const ctx = createRenameCallbackContext("other:data", 100);
    const result = await handleRenameCancel(ctx);

    expect(result).toBe(false);
  });

  it("handles inactive rename when isWaitingForName is false", async () => {
    // renameManager is already idle (isWaitingForName returns false)
    const ctx = createRenameCallbackContext(RENAME_CANCEL_CALLBACK, 100);
    const result = await handleRenameCancel(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("rename.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles wrong interaction kind", async () => {
    renameManager.startWaiting("session-1", "/dir", "Old Title");
    renameManager.setMessageId(100);

    // Set interaction to a non-rename kind
    interactionManager.start({
      kind: "inline",
      expectedInput: "callback",
      metadata: { menuKind: "settings", messageId: 100 },
    });

    const ctx = createRenameCallbackContext(RENAME_CANCEL_CALLBACK, 100);
    const result = await handleRenameCancel(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("rename.inactive_callback"),
      show_alert: true,
    });
    // renameManager should be cleared
    expect(renameManager.isWaitingForName()).toBe(false);
  });

  it("handles message ID mismatch", async () => {
    renameManager.startWaiting("session-1", "/dir", "Old Title");
    renameManager.setMessageId(200); // stored messageId is 200

    // Set interaction to rename kind with matching metadata messageId
    interactionManager.start({
      kind: "rename",
      expectedInput: "text",
      metadata: { messageId: 200 },
    });

    // Callback messageId is 100, which doesn't match renameManager's 200
    const ctx = createRenameCallbackContext(RENAME_CANCEL_CALLBACK, 100);
    const result = await handleRenameCancel(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("rename.inactive_callback"),
      show_alert: true,
    });
    // renameManager should still be waiting
    expect(renameManager.isWaitingForName()).toBe(true);
  });

  it("successfully cancels rename", async () => {
    renameManager.startWaiting("session-1", "/dir", "Old Title");
    renameManager.setMessageId(100);

    interactionManager.start({
      kind: "rename",
      expectedInput: "text",
      metadata: { messageId: 100 },
    });

    expect(renameManager.isWaitingForName()).toBe(true);

    const ctx = createRenameCallbackContext(RENAME_CANCEL_CALLBACK, 100);
    const result = await handleRenameCancel(ctx);

    expect(result).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith();
    expect(ctx.editMessageText).toHaveBeenCalledWith(t("rename.cancelled"));
    expect(renameManager.isWaitingForName()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
  });
});
