import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { taskCreationManager } from "../../../src/app/managers/scheduled-task-creation-manager.js";
import { handleTaskCallback, handleTaskListCallback } from "../../../src/bot/callbacks/scheduled-task-callback-handler.js";
import {
  TASK_CANCEL_CALLBACK,
  TASK_RETRY_SCHEDULE_CALLBACK,
  TASKLIST_CALLBACK_PREFIX,
  TASKLIST_CANCEL_CALLBACK,
  TASKLIST_DELETE_PREFIX,
  TASKLIST_OPEN_PREFIX,
} from "../../../src/bot/menus/scheduled-task-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getScheduledTaskMock: vi.fn<() => { id: string; prompt: string; scheduleSummary: string; kind: string; cron: string | null; timezone: string; nextRunAt: string | null; lastRunAt: string | null; runCount: number; projectWorktree: string; model: { providerID: string; modelID: string; variant: string | null } } | undefined>(),
  removeScheduledTaskMock: vi.fn(),
  scheduledTaskRuntimeRemoveTaskMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  loggerInfoMock: vi.fn(),
  loggerDebugMock: vi.fn(),
  getDateLocaleMock: vi.fn<() => string>(),
}));

vi.mock("../../../src/app/stores/scheduled-task-store.js", () => ({
  getScheduledTask: mocked.getScheduledTaskMock,
  removeScheduledTask: mocked.removeScheduledTaskMock,
}));

vi.mock("../../../src/app/services/scheduled-task-runtime-service.js", () => ({
  scheduledTaskRuntime: {
    removeTask: mocked.scheduledTaskRuntimeRemoveTaskMock,
  },
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    error: mocked.loggerErrorMock,
    info: mocked.loggerInfoMock,
    debug: mocked.loggerDebugMock,
  },
}));

vi.mock("../../../src/i18n/index.js", () => ({
  t: (key: string) => key,
  getDateLocale: mocked.getDateLocaleMock,
}));

vi.mock("../../../src/config.js", () => ({
  config: {
    bot: {
      sessionsListLimit: 5,
      messagesListLimit: 10,
      locale: "en",
      messageFormatMode: "markdown",
    },
    telegram: { token: "test", allowedUserId: 777, proxyUrl: "" },
    opencode: { apiUrl: "http://localhost:4096", username: "opencode", password: "", model: { provider: "openai", modelId: "gpt-5" } },
    server: { logLevel: "error" },
    files: { maxFileSizeKb: 100 },
    stt: { apiUrl: "", apiKey: "", model: "", language: "" },
  },
}));

const sampleTask = {
  id: "task-1",
  prompt: "Run tests",
  scheduleSummary: "every 5 minutes",
  kind: "cron" as const,
  cron: "*/5 * * * *",
  timezone: "UTC",
  nextRunAt: "2026-07-28T12:00:00Z",
  lastRunAt: null,
  runCount: 0,
  projectWorktree: "D:/repo",
  model: { providerID: "openai", modelID: "gpt-5", variant: null },
};

function createTaskCallbackContext(data: string, messageId: number): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: { message_id: messageId },
    } as Context["callbackQuery"],
    api: {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
      deleteMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    } as unknown as Context["api"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue({ message_id: 200 }),
  } as unknown as Context;
}

function setupTaskInteraction(flowOptions?: {
  scheduleRequestMessageId?: number;
  previewMessageId?: number;
  promptRequestMessageId?: number;
}): void {
  const state = taskCreationManager.start("project-1", "D:/repo", {
    providerID: "openai",
    modelID: "gpt-5",
    variant: null,
  });

  const opts = {
    scheduleRequestMessageId: 100,
    previewMessageId: 101,
    promptRequestMessageId: 102,
    ...flowOptions,
  };

  if (state) {
    taskCreationManager.setScheduleRequestMessageId(opts.scheduleRequestMessageId);
    taskCreationManager.setParsedSchedule("every 5 minutes", {
      kind: "cron",
      isoString: "*/5 * * * *",
      humanSummary: "every 5 minutes",
    }, opts.previewMessageId);
    taskCreationManager.setPromptRequestMessageId(opts.promptRequestMessageId);
  }

  interactionManager.start({
    kind: "task",
    expectedInput: "text",
    metadata: {
      flow: "task",
      stage: "awaiting_prompt",
      projectId: "project-1",
      projectWorktree: "D:/repo",
    },
  });
}

function setupTaskListInteractionListStage(messageId: number): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "tasklist",
      stage: "list",
      messageId,
    },
  });
}

function setupTaskListInteractionDetailStage(messageId: number, taskId: string): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "tasklist",
      stage: "detail",
      messageId,
      taskId,
    },
  });
}

describe("bot/callbacks/scheduled-task-callback-handler", () => {
  beforeEach(() => {
    taskCreationManager.clear();
    interactionManager.clear("test_setup");

    mocked.getScheduledTaskMock.mockReset();
    mocked.removeScheduledTaskMock.mockClear();
    mocked.scheduledTaskRuntimeRemoveTaskMock.mockClear();
    mocked.loggerErrorMock.mockClear();
    mocked.loggerInfoMock.mockClear();
    mocked.getDateLocaleMock.mockReturnValue("en-US");

    mocked.getScheduledTaskMock.mockReturnValue(sampleTask);
  });

  describe("handleTaskCallback", () => {
    it("returns false when data is not a task callback", async () => {
      const ctx = createTaskCallbackContext("other:data", 500);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(false);
    });

    it("shows inactive callback when no flow state", async () => {
      const ctx = createTaskCallbackContext(TASK_CANCEL_CALLBACK, 500);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "task.inactive_callback",
        show_alert: true,
      });
    });

    it("shows inactive callback when no task interaction", async () => {
      taskCreationManager.start("project-1", "D:/repo", {
        providerID: "openai",
        modelID: "gpt-5",
        variant: null,
      });
      // interaction is "custom", not "task"
      interactionManager.start({
        kind: "custom",
        expectedInput: "callback",
        metadata: { flow: "other" },
      });
      const ctx = createTaskCallbackContext(TASK_CANCEL_CALLBACK, 500);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "task.inactive_callback",
        show_alert: true,
      });
    });

    it("handles cancel callback", async () => {
      setupTaskInteraction();
      const ctx = createTaskCallbackContext(TASK_CANCEL_CALLBACK, 101);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "task.cancel_callback" });
      expect(ctx.reply).toHaveBeenCalledWith("task.cancelled");
      expect(taskCreationManager.getState()).toBeNull();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("handles retry schedule callback", async () => {
      setupTaskInteraction({ previewMessageId: 101 });
      const ctx = createTaskCallbackContext(TASK_RETRY_SCHEDULE_CALLBACK, 101);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(true);

      expect(taskCreationManager.isWaitingForSchedule()).toBe(true);

      const state = interactionManager.getSnapshot();
      expect(state?.kind).toBe("task");
      expect(state?.expectedInput).toBe("text");
      expect(state?.metadata.stage).toBe("awaiting_schedule");
    });

    it("shows inactive callback when retry is called but not waiting for prompt", async () => {
      const flowState = taskCreationManager.start("project-1", "D:/repo", {
        providerID: "openai",
        modelID: "gpt-5",
        variant: null,
      });
      // state is awaiting_schedule, not awaiting_prompt
      taskCreationManager.setScheduleRequestMessageId(100);
      interactionManager.start({
        kind: "task",
        expectedInput: "text",
        metadata: {
          flow: "task",
          stage: "awaiting_schedule",
          projectId: "project-1",
          projectWorktree: "D:/repo",
        },
      });
      const ctx = createTaskCallbackContext(TASK_RETRY_SCHEDULE_CALLBACK, 100);
      const result = await handleTaskCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "task.inactive_callback",
        show_alert: true,
      });
    });
  });

  describe("handleTaskListCallback", () => {
    it("returns false when data does not start with TASKLIST_CALLBACK_PREFIX", async () => {
      const ctx = createTaskCallbackContext("other:data", 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(false);
    });

    it("shows inactive callback when no metadata", async () => {
      const ctx = createTaskCallbackContext(TASKLIST_CANCEL_CALLBACK, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "tasklist.inactive_callback",
        show_alert: true,
      });
    });

    it("shows inactive callback when messageId does not match", async () => {
      setupTaskListInteractionListStage(500);
      const ctx = createTaskCallbackContext(TASKLIST_CANCEL_CALLBACK, 999);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "tasklist.inactive_callback",
        show_alert: true,
      });
    });

    it("handles cancel callback", async () => {
      setupTaskListInteractionListStage(500);
      const ctx = createTaskCallbackContext(TASKLIST_CANCEL_CALLBACK, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "tasklist.cancelled_callback" });
      expect(ctx.deleteMessage).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("opens task detail", async () => {
      setupTaskListInteractionListStage(500);
      const ctx = createTaskCallbackContext(`${TASKLIST_OPEN_PREFIX}task-1`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(mocked.getScheduledTaskMock).toHaveBeenCalledWith("task-1");
      expect(ctx.editMessageText).toHaveBeenCalled();
      expect(ctx.answerCallbackQuery).toHaveBeenCalled();
      const state = interactionManager.getSnapshot();
      expect(state?.metadata.stage).toBe("detail");
      expect(state?.metadata.taskId).toBe("task-1");
    });

    it("shows inactive callback when task is missing", async () => {
      mocked.getScheduledTaskMock.mockReturnValue(undefined);
      setupTaskListInteractionListStage(500);
      const ctx = createTaskCallbackContext(`${TASKLIST_OPEN_PREFIX}task-missing`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "tasklist.inactive_callback",
        show_alert: true,
      });
      expect(ctx.deleteMessage).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("deletes a task", async () => {
      setupTaskListInteractionDetailStage(500, "task-1");
      const ctx = createTaskCallbackContext(`${TASKLIST_DELETE_PREFIX}task-1`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(mocked.removeScheduledTaskMock).toHaveBeenCalledWith("task-1");
      expect(mocked.scheduledTaskRuntimeRemoveTaskMock).toHaveBeenCalledWith("task-1");
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: "tasklist.deleted_callback" });
      expect(ctx.deleteMessage).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });

    it("shows inactive callback when delete taskId does not match metadata", async () => {
      setupTaskListInteractionDetailStage(500, "task-1");
      const ctx = createTaskCallbackContext(`${TASKLIST_DELETE_PREFIX}task-wrong`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "tasklist.inactive_callback",
        show_alert: true,
      });
      expect(mocked.removeScheduledTaskMock).not.toHaveBeenCalled();
    });

    it("shows inactive callback when open is called from detail stage", async () => {
      setupTaskListInteractionDetailStage(500, "task-1");
      const ctx = createTaskCallbackContext(`${TASKLIST_OPEN_PREFIX}task-2`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "tasklist.inactive_callback",
        show_alert: true,
      });
    });

    it("handles unknown callback data", async () => {
      setupTaskListInteractionListStage(500);
      const ctx = createTaskCallbackContext(`${TASKLIST_CALLBACK_PREFIX}unknown`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
        text: "callback.processing_error",
        show_alert: true,
      });
    });

    it("catches unexpected errors and clears interaction", async () => {
      setupTaskListInteractionListStage(500);
      mocked.getScheduledTaskMock.mockImplementation(() => {
        throw new Error("unexpected");
      });
      const ctx = createTaskCallbackContext(`${TASKLIST_OPEN_PREFIX}task-1`, 500);
      const result = await handleTaskListCallback(ctx);
      expect(result).toBe(true);
      expect(mocked.loggerErrorMock).toHaveBeenCalled();
      expect(interactionManager.getSnapshot()).toBeNull();
    });
  });
});
