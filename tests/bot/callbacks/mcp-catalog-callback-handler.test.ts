import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { McpCatalogServerItem } from "../../../src/app/services/mcp-catalog-service.js";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { handleMcpsCallback } from "../../../src/bot/callbacks/mcp-catalog-callback-handler.js";
import {
  MCPS_CALLBACK_BACK,
  MCPS_CALLBACK_CANCEL,
  MCPS_CALLBACK_PREFIX,
  MCPS_CALLBACK_SELECT_PREFIX,
  MCPS_CALLBACK_TOGGLE,
} from "../../../src/bot/menus/mcp-catalog-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  loadMcpCatalogMock: vi.fn(),
  toggleMcpCatalogServerMock: vi.fn(),
}));

vi.mock("../../../src/app/services/mcp-catalog-service.js", () => ({
  loadMcpCatalog: mocked.loadMcpCatalogMock,
  toggleMcpCatalogServer: mocked.toggleMcpCatalogServerMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const SAMPLE_SERVERS: McpCatalogServerItem[] = [
  { name: "filesystem", status: { status: "connected" } },
  { name: "github", status: { status: "disabled" } },
  { name: "database", status: { status: "failed", error: "Connection refused" } },
];

function createContext(data: string, messageId: number): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function setupListState(servers: McpCatalogServerItem[] = SAMPLE_SERVERS, messageId: number = 100): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "mcps",
      stage: "list",
      messageId,
      projectDirectory: "/test/project",
      servers,
    },
  });
}

function setupDetailState(
  serverName: string = "filesystem",
  servers: McpCatalogServerItem[] = SAMPLE_SERVERS,
  messageId: number = 100,
): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "mcps",
      stage: "detail",
      messageId,
      projectDirectory: "/test/project",
      serverName,
      servers,
    },
  });
}

describe("bot MCP catalog callback handler", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");
    vi.clearAllMocks();

    mocked.loadMcpCatalogMock.mockReset();
    mocked.loadMcpCatalogMock.mockResolvedValue(SAMPLE_SERVERS);

    mocked.toggleMcpCatalogServerMock.mockReset();
    mocked.toggleMcpCatalogServerMock.mockResolvedValue(undefined);
  });

  it("returns false when callback data doesn't match prefix", async () => {
    const ctx = createContext("some-other-prefix:data", 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles inactive callback when no metadata exists", async () => {
    const ctx = createContext(`${MCPS_CALLBACK_PREFIX}cancel`, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles inactive callback when messageId mismatches", async () => {
    setupListState();
    const ctx = createContext(`${MCPS_CALLBACK_PREFIX}cancel`, 999);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles cancel callback - clears interaction and deletes message", async () => {
    setupListState();
    const ctx = createContext(MCPS_CALLBACK_CANCEL, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("inline.cancelled_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("handles back from detail - loads catalog and transitions to list", async () => {
    setupDetailState("filesystem");
    const ctx = createContext(MCPS_CALLBACK_BACK, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.loadMcpCatalogMock).toHaveBeenCalledWith("/test/project");
    expect(ctx.editMessageText).toHaveBeenCalledWith(
      t("mcps.select"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("list");
  });

  it("handles back when not in detail stage - answers error", async () => {
    setupListState();
    const ctx = createContext(MCPS_CALLBACK_BACK, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("callback.processing_error"),
      show_alert: true,
    });
  });

  it("handles toggle - toggles server and updates detail view", async () => {
    setupDetailState("filesystem");
    const ctx = createContext(MCPS_CALLBACK_TOGGLE, 100);

    // After toggling, loadMcpCatalog returns updated servers
    const updatedServers: McpCatalogServerItem[] = [
      { name: "filesystem", status: { status: "disabled" } },
      { name: "github", status: { status: "disabled" } },
      { name: "database", status: { status: "failed", error: "Connection refused" } },
    ];
    mocked.loadMcpCatalogMock.mockResolvedValue(updatedServers);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(mocked.toggleMcpCatalogServerMock).toHaveBeenCalledWith(
      "/test/project",
      "filesystem",
      false, // connected -> disable
    );
    expect(mocked.loadMcpCatalogMock).toHaveBeenCalledTimes(1); // called during toggle to refresh
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("mcps.disabling") });

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("detail");
    expect(snapshot!.metadata.serverName).toBe("filesystem");
  });

  it("handles toggle when server not found after update - falls back to list", async () => {
    setupDetailState("filesystem");
    const ctx = createContext(MCPS_CALLBACK_TOGGLE, 100);

    // After toggling, the server disappeared from the catalog
    const updatedServers: McpCatalogServerItem[] = [
      { name: "github", status: { status: "disabled" } },
    ];
    mocked.loadMcpCatalogMock.mockResolvedValue(updatedServers);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.editMessageText).toHaveBeenCalledWith(
      t("mcps.select"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("list");
  });

  it("handles toggle when not in detail stage - answers error", async () => {
    setupListState();
    const ctx = createContext(MCPS_CALLBACK_TOGGLE, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("callback.processing_error"),
      show_alert: true,
    });
  });

  it("handles server selection (select callback) - shows detail view and transitions", async () => {
    setupListState();
    const selectData = `${MCPS_CALLBACK_SELECT_PREFIX}0`;
    const ctx = createContext(selectData, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("detail");
    expect(snapshot!.metadata.serverName).toBe("filesystem");
  });

  it("handles selection with invalid server index", async () => {
    setupListState();
    const selectData = `${MCPS_CALLBACK_SELECT_PREFIX}99`;
    const ctx = createContext(selectData, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("inline.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles selection when not in list stage - answers error", async () => {
    setupDetailState("filesystem");
    const selectData = `${MCPS_CALLBACK_SELECT_PREFIX}0`;
    const ctx = createContext(selectData, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("callback.processing_error"),
      show_alert: true,
    });
  });

  it("handles unknown callback data gracefully", async () => {
    setupListState();
    const ctx = createContext(`${MCPS_CALLBACK_PREFIX}unknown_action`, 100);

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("callback.unknown_command") });
  });

  it("handles errors by clearing interaction and answering toggle_error", async () => {
    setupDetailState("filesystem");
    const ctx = createContext(MCPS_CALLBACK_TOGGLE, 100);

    mocked.toggleMcpCatalogServerMock.mockRejectedValue(new Error("toggle failed"));

    const handled = await handleMcpsCallback(ctx);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("mcps.toggle_error") });
    expect(interactionManager.getSnapshot()).toBeNull();
  });
});
