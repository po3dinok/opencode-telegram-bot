import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { handleInlineMenuCancel } from "../../../src/bot/callbacks/inline-menu-cancel-callback-handler.js";
import { t } from "../../../src/i18n/index.js";
import {
  INLINE_MENU_CANCEL_PREFIX,
  LEGACY_CONTEXT_CANCEL_CALLBACK,
} from "../../../src/bot/menus/inline-menu.js";

const mocked = vi.hoisted(() => ({
  clearActiveInlineMenu: vi.fn(),
  ensureActiveInlineMenu: vi.fn<() => Promise<boolean>>(),
  isInlineMenuKind: vi.fn<(value: string) => boolean>(),
}));

vi.mock("../../../src/bot/menus/inline-menu.js", () => ({
  clearActiveInlineMenu: mocked.clearActiveInlineMenu,
  ensureActiveInlineMenu: mocked.ensureActiveInlineMenu,
  isInlineMenuKind: mocked.isInlineMenuKind,
  INLINE_MENU_CANCEL_PREFIX: "inline:cancel:",
  LEGACY_CONTEXT_CANCEL_CALLBACK: "compact:cancel",
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

function createCallbackContext(data: string | undefined, messageId: number = 100): Context {
  return {
    chat: { id: 123 },
    callbackQuery: data
      ? ({
          data,
          message: {
            message_id: messageId,
          },
        } as Context["callbackQuery"])
      : undefined,
    api: {} as Context["api"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("bot inline menu cancel callback handler", () => {
  beforeEach(() => {
    mocked.clearActiveInlineMenu.mockReset();
    mocked.ensureActiveInlineMenu.mockReset();
    mocked.isInlineMenuKind.mockReset();
  });

  it("returns false when callback data is undefined", async () => {
    const ctx = createCallbackContext(undefined);

    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(false);
  });

  it("returns false when callback data is empty string", async () => {
    const ctx = createCallbackContext("");

    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(false);
  });

  it("handles legacy context:cancel callback (compact:cancel)", async () => {
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const ctx = createCallbackContext(LEGACY_CONTEXT_CANCEL_CALLBACK, 100);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(true);
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "context");
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("inline_menu_cancel:context");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.cancelled_callback"),
    });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("handles cancel:{kind} callback pattern", async () => {
    mocked.isInlineMenuKind.mockReturnValue(true);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const ctx = createCallbackContext(`${INLINE_MENU_CANCEL_PREFIX}model`, 200);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(true);
    expect(mocked.isInlineMenuKind).toHaveBeenCalledWith("model");
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "model");
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("inline_menu_cancel:model");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.cancelled_callback"),
    });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("handles inactive menu (ensureActiveInlineMenu returns false)", async () => {
    mocked.isInlineMenuKind.mockReturnValue(true);
    mocked.ensureActiveInlineMenu.mockResolvedValue(false);

    const ctx = createCallbackContext(`${INLINE_MENU_CANCEL_PREFIX}session`, 300);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(true);
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "session");
    expect(mocked.clearActiveInlineMenu).not.toHaveBeenCalled();
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("returns false for unknown menu kind", async () => {
    mocked.isInlineMenuKind.mockReturnValue(false);

    const ctx = createCallbackContext(`${INLINE_MENU_CANCEL_PREFIX}unknownkind`, 400);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(false);
    expect(mocked.isInlineMenuKind).toHaveBeenCalledWith("unknownkind");
    expect(mocked.ensureActiveInlineMenu).not.toHaveBeenCalled();
  });

  it("handles settings menu kind as close instead of cancel", async () => {
    mocked.isInlineMenuKind.mockReturnValue(true);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const ctx = createCallbackContext(`${INLINE_MENU_CANCEL_PREFIX}settings`, 500);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(true);
    expect(mocked.isInlineMenuKind).toHaveBeenCalledWith("settings");
    expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, "settings");
    expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith("inline_menu_cancel:settings");
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.cancelled_callback"),
    });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
  });

  it("returns false for callback data not matching any cancel pattern", async () => {
    const ctx = createCallbackContext("some:random:callback", 600);
    const result = await handleInlineMenuCancel(ctx);

    expect(result).toBe(false);
    expect(mocked.ensureActiveInlineMenu).not.toHaveBeenCalled();
  });

  it("handles multiple cancel kinds correctly (project, agent, variant)", async () => {
    mocked.isInlineMenuKind.mockReturnValue(true);
    mocked.ensureActiveInlineMenu.mockResolvedValue(true);

    const kinds = ["project", "agent", "variant", "open", "ls", "worktree"] as const;
    for (const kind of kinds) {
      mocked.clearActiveInlineMenu.mockClear();
      mocked.ensureActiveInlineMenu.mockClear();

      const ctx = createCallbackContext(`${INLINE_MENU_CANCEL_PREFIX}${kind}`, 700);
      const result = await handleInlineMenuCancel(ctx);

      expect(result).toBe(true);
      expect(mocked.ensureActiveInlineMenu).toHaveBeenCalledWith(ctx, kind);
      expect(mocked.clearActiveInlineMenu).toHaveBeenCalledWith(`inline_menu_cancel:${kind}`);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: t("inline.cancelled_callback"),
      });
      expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    }
  });
});
