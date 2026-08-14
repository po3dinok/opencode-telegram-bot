import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { Bot } from "grammy";
import type { CommandCatalogItem } from "../../../src/app/services/command-catalog-service.js";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { handleCommandsCallback, type ExecuteCommandDeps } from "../../../src/bot/callbacks/command-catalog-callback-handler.js";
import {
  COMMANDS_CALLBACK_CANCEL,
  COMMANDS_CALLBACK_EXECUTE,
  COMMANDS_CALLBACK_PREFIX,
} from "../../../src/bot/menus/command-catalog-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  sessionStatusMock: vi.fn(),
  sessionCommandMock: vi.fn(),
  sessionCreateMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  setCurrentSessionMock: vi.fn(),
  clearSessionMock: vi.fn(),
  getCurrentProjectMock: vi.fn(),
  getStoredAgentMock: vi.fn(),
  resolveProjectAgentMock: vi.fn(),
  getStoredModelMock: vi.fn(),
  attachToSessionMock: vi.fn(),
  detachAttachedSessionMock: vi.fn(),
  markAttachedSessionBusyMock: vi.fn(),
  markAttachedSessionIdleMock: vi.fn(),
  foregroundSessionStateMock: {
    markBusy: vi.fn(),
    markIdle: vi.fn(),
    clearAll: vi.fn(),
  },
  assistantRunStateMock: {
    startRun: vi.fn(),
    clearRun: vi.fn(),
    clearAll: vi.fn(),
  },
  externalUserInputSuppressionManagerMock: {
    register: vi.fn(),
  },
  summaryAggregatorMock: {
    clear: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  ingestSessionInfoForCacheMock: vi.fn(),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      status: mocked.sessionStatusMock,
      command: mocked.sessionCommandMock,
      create: mocked.sessionCreateMock,
    },
  },
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
}));

vi.mock("../../../src/app/services/session-service.js", () => ({
  getCurrentSession: mocked.getCurrentSessionMock,
  setCurrentSession: mocked.setCurrentSessionMock,
  clearSession: mocked.clearSessionMock,
}));

vi.mock("../../../src/app/services/agent-selection-service.js", () => ({
  getStoredAgent: mocked.getStoredAgentMock,
  resolveProjectAgent: mocked.resolveProjectAgentMock,
}));

vi.mock("../../../src/app/services/model-selection-service.js", () => ({
  getStoredModel: mocked.getStoredModelMock,
}));

vi.mock("../../../src/app/services/attach-service.js", () => ({
  attachToSession: mocked.attachToSessionMock,
  detachAttachedSession: mocked.detachAttachedSessionMock,
  markAttachedSessionBusy: mocked.markAttachedSessionBusyMock,
  markAttachedSessionIdle: mocked.markAttachedSessionIdleMock,
}));

vi.mock("../../../src/app/managers/foreground-session-state-manager.js", () => ({
  foregroundSessionState: mocked.foregroundSessionStateMock,
}));

vi.mock("../../../src/app/managers/assistant-run-state-manager.js", () => ({
  assistantRunState: mocked.assistantRunStateMock,
}));

vi.mock("../../../src/app/managers/external-input-suppression-manager.js", () => ({
  externalUserInputSuppressionManager: mocked.externalUserInputSuppressionManagerMock,
}));

vi.mock("../../../src/app/managers/summary-aggregation-manager.js", () => ({
  summaryAggregator: mocked.summaryAggregatorMock,
}));

vi.mock("../../../src/app/services/session-cache-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/app/services/session-cache-service.js")>()),
  ingestSessionInfoForCache: mocked.ingestSessionInfoForCacheMock,
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: ({
    task,
    onSuccess,
    onError,
  }: {
    task: () => Promise<unknown>;
    onSuccess?: (value: unknown) => void | Promise<void>;
    onError?: (error: unknown) => void | Promise<void>;
  }) => {
    void task()
      .then((result) => {
        if (onSuccess) {
          void onSuccess(result);
        }
      })
      .catch((error) => {
        if (onError) {
          void onError(error);
        }
      });
  },
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const SAMPLE_COMMANDS: CommandCatalogItem[] = [
  { name: "test", description: "Run tests" },
  { name: "lint", description: "Lint code" },
  { name: "build", description: "Build project" },
];

function createDeps(): ExecuteCommandDeps {
  return {
    bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Bot<Context>,
    ensureEventSubscription: vi.fn().mockResolvedValue(undefined),
  };
}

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
    reply: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function setupListState(messageId: number = 100): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "commands",
      stage: "list",
      messageId,
      projectDirectory: "/test/project",
      commands: SAMPLE_COMMANDS,
      page: 0,
    },
  });
}

function setupConfirmState(commandName: string = "test", messageId: number = 100): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "mixed",
    metadata: {
      flow: "commands",
      stage: "confirm",
      messageId,
      projectDirectory: "/test/project",
      commandName,
    },
  });
}

describe("bot commands catalog callback handler", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");
    vi.clearAllMocks();

    mocked.sessionStatusMock.mockReset();
    mocked.sessionStatusMock.mockResolvedValue({
      data: { "session-1": { type: "idle" } },
      error: null,
    });

    mocked.sessionCommandMock.mockReset();
    mocked.sessionCommandMock.mockResolvedValue({ error: null });

    mocked.sessionCreateMock.mockReset();
    mocked.sessionCreateMock.mockResolvedValue({
      data: { id: "session-1", title: "Test Session" },
      error: null,
    });

    mocked.getCurrentSessionMock.mockReset();
    mocked.getCurrentSessionMock.mockReturnValue({
      id: "session-1",
      title: "Test Session",
      directory: "/test/project",
    });

    mocked.setCurrentSessionMock.mockReset();
    mocked.clearSessionMock.mockReset();
    mocked.getCurrentProjectMock.mockReset();
    mocked.getCurrentProjectMock.mockReturnValue({
      id: "project-1",
      worktree: "/test/project",
    });
    mocked.getStoredAgentMock.mockReset();
    mocked.getStoredAgentMock.mockReturnValue("build");
    mocked.resolveProjectAgentMock.mockReset();
    mocked.resolveProjectAgentMock.mockResolvedValue("build");
    mocked.getStoredModelMock.mockReset();
    mocked.getStoredModelMock.mockReturnValue({
      providerID: "test-provider",
      modelID: "test-model",
      variant: "default",
    });
    mocked.attachToSessionMock.mockReset();
    mocked.attachToSessionMock.mockResolvedValue(undefined);
    mocked.detachAttachedSessionMock.mockReset();
    mocked.markAttachedSessionBusyMock.mockReset();
    mocked.markAttachedSessionBusyMock.mockResolvedValue(undefined);
    mocked.markAttachedSessionIdleMock.mockReset();
    mocked.ingestSessionInfoForCacheMock.mockReset();
  });

  it("returns false when callback data doesn't match prefix", async () => {
    const ctx = createContext("some-other-prefix:data", 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles inactive callback when no metadata exists", async () => {
    const ctx = createContext(`${COMMANDS_CALLBACK_PREFIX}cancel`, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("commands.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles inactive callback when messageId mismatches", async () => {
    setupListState(100);
    const ctx = createContext(`${COMMANDS_CALLBACK_PREFIX}cancel`, 999);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("commands.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles cancel callback - clears interaction and deletes message", async () => {
    setupListState(100);
    const ctx = createContext(COMMANDS_CALLBACK_CANCEL, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("commands.cancelled_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("handles execute callback in confirm stage", async () => {
    setupConfirmState("test", 100);
    const ctx = createContext(COMMANDS_CALLBACK_EXECUTE, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("commands.execute_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(interactionManager.getSnapshot()).toBeNull();

    expect(ctx.reply).toHaveBeenCalledTimes(1);
    const replyCall = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(replyCall[0]).toContain("/test");

    expect(mocked.attachToSessionMock).toHaveBeenCalledTimes(1);
    expect(mocked.sessionStatusMock).toHaveBeenCalledTimes(1);
    expect(mocked.resolveProjectAgentMock).toHaveBeenCalledTimes(1);
    expect(mocked.getStoredModelMock).toHaveBeenCalledTimes(1);
    expect(mocked.foregroundSessionStateMock.markBusy).toHaveBeenCalledTimes(1);
    expect(mocked.markAttachedSessionBusyMock).toHaveBeenCalledTimes(1);
    expect(mocked.assistantRunStateMock.startRun).toHaveBeenCalledTimes(1);
    expect(mocked.externalUserInputSuppressionManagerMock.register).toHaveBeenCalledTimes(1);
    expect(mocked.sessionCommandMock).toHaveBeenCalledTimes(1);
  });

  it("handles execute callback when not in confirm stage - answers inactive", async () => {
    setupListState(100);
    const ctx = createContext(COMMANDS_CALLBACK_EXECUTE, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("commands.inactive_callback"),
      show_alert: true,
    });
    expect(ctx.deleteMessage).not.toHaveBeenCalled();
  });

  it("handles page navigation and edits keyboard", async () => {
    const manyCommands: CommandCatalogItem[] = Array.from({ length: 15 }, (_, i) => ({
      name: `cmd-${i}`,
      description: `Command ${i}`,
    }));

    interactionManager.start({
      kind: "custom",
      expectedInput: "callback",
      metadata: {
        flow: "commands",
        stage: "list",
        messageId: 100,
        projectDirectory: "/test/project",
        commands: manyCommands,
        page: 0,
      },
    });

    const pageData = `${COMMANDS_CALLBACK_PREFIX}page:1`;
    const ctx = createContext(pageData, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("list");
    expect(snapshot!.metadata.page).toBe(1);
  });

  it("handles page out of bounds and answers page_empty_callback", async () => {
    const manyCommands: CommandCatalogItem[] = Array.from({ length: 25 }, (_, i) => ({
      name: `cmd-${i}`,
      description: `Command ${i}`,
    }));

    interactionManager.start({
      kind: "custom",
      expectedInput: "callback",
      metadata: {
        flow: "commands",
        stage: "list",
        messageId: 100,
        projectDirectory: "/test/project",
        commands: manyCommands,
        page: 0,
      },
    });

    // 25 items at pageSize=10 => totalPages=3 (pages 0,1,2). Page 3 is out of bounds.
    const pageData = `${COMMANDS_CALLBACK_PREFIX}page:3`;
    const ctx = createContext(pageData, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("commands.page_empty_callback") });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles skill/command selection and transitions to confirm stage", async () => {
    setupListState(100);
    const selectData = `${COMMANDS_CALLBACK_PREFIX}select:0`;
    const ctx = createContext(selectData, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.editMessageText).toHaveBeenCalledWith(
      expect.stringContaining("test"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("confirm");
    expect(snapshot!.metadata.commandName).toBe("test");
    expect(snapshot!.expectedInput).toBe("mixed");
  });

  it("handles selection when command index is out of bounds", async () => {
    setupListState(100);
    const selectData = `${COMMANDS_CALLBACK_PREFIX}select:99`;
    const ctx = createContext(selectData, 100);
    const deps = createDeps();

    const handled = await handleCommandsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("commands.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles errors by clearing interaction and answering error", async () => {
    setupListState(100);
    const ctx = createContext(COMMANDS_CALLBACK_CANCEL, 100);
    const deps = createDeps();

    ctx.deleteMessage = vi.fn().mockRejectedValue(new Error("boom")) as never;

    const handled = await handleCommandsCallback(ctx, deps);

    // The handler catches the error internally, clears interaction, and answers with error
    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    // interaction should be cleared after error
    expect(interactionManager.getSnapshot()).toBeNull();
  });
});
