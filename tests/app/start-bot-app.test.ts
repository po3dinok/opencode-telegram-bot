import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  createBotMock: vi.fn(),
  cleanupBotRuntimeMock: vi.fn(),
  autoRestartStartMock: vi.fn(),
  autoRestartStopMock: vi.fn(),
  notifyOpencodeReadyIfHealthyMock: vi.fn(),
  registerOpenCodeReadyRefreshHandlerMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  scheduledTaskInitializeMock: vi.fn(),
  scheduledTaskShutdownMock: vi.fn(),
  reconcileStoredModelSelectionMock: vi.fn(),
  clearServiceStateFileMock: vi.fn(),
  isServiceChildProcessMock: vi.fn(),
  getServiceStateFilePathFromEnvMock: vi.fn(),
  loggerInfoMock: vi.fn(),
  loggerWarnMock: vi.fn(),
  loggerDebugMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  initializeLoggerMock: vi.fn(),
  getLogFilePathMock: vi.fn(),
  acquireInstanceLockMock: vi.fn(),
  releaseInstanceLockMock: vi.fn(),
  isTelegramConflictErrorMock: vi.fn(),
  config: {
    opencode: {
      apiUrl: "http://localhost:4096",
    },
    telegram: {
      allowedUserId: 123,
    },
  },
}));

vi.mock("../../src/bot/index.js", () => ({
  cleanupBotRuntime: mocked.cleanupBotRuntimeMock,
  createBot: mocked.createBotMock,
}));

vi.mock("../../src/config.js", () => ({
  config: mocked.config,
}));

vi.mock("../../src/opencode/auto-restart.js", () => ({
  opencodeAutoRestartService: {
    start: mocked.autoRestartStartMock,
    stop: mocked.autoRestartStopMock,
  },
}));

vi.mock("../../src/opencode/ready-refresh.js", () => ({
  notifyOpencodeReadyIfHealthy: mocked.notifyOpencodeReadyIfHealthyMock,
  registerOpenCodeReadyRefreshHandler: mocked.registerOpenCodeReadyRefreshHandlerMock,
}));

vi.mock("../../src/app/stores/settings-store.js", () => ({
  loadSettings: mocked.loadSettingsMock,
}));

vi.mock("../../src/app/services/scheduled-task-runtime-service.js", () => ({
  scheduledTaskRuntime: {
    initialize: mocked.scheduledTaskInitializeMock,
    shutdown: mocked.scheduledTaskShutdownMock,
  },
}));

vi.mock("../../src/app/services/model-selection-service.js", () => ({
  reconcileStoredModelSelection: mocked.reconcileStoredModelSelectionMock,
}));

vi.mock("../../src/runtime/mode.js", () => ({
  getRuntimeMode: () => "source",
}));

vi.mock("../../src/runtime/paths.js", () => ({
  getRuntimePaths: () => ({ envFilePath: ".env" }),
}));

vi.mock("../../src/runtime/service/manager.js", () => ({
  clearServiceStateFile: mocked.clearServiceStateFileMock,
}));

vi.mock("../../src/runtime/service/env.js", () => ({
  getServiceStateFilePathFromEnv: mocked.getServiceStateFilePathFromEnvMock,
  isServiceChildProcess: mocked.isServiceChildProcessMock,
}));

vi.mock("../../src/utils/logger.js", () => ({
  getLogFilePath: mocked.getLogFilePathMock,
  initializeLogger: mocked.initializeLoggerMock,
  logger: {
    debug: mocked.loggerDebugMock,
    info: mocked.loggerInfoMock,
    warn: mocked.loggerWarnMock,
    error: mocked.loggerErrorMock,
  },
}));

vi.mock("../../src/utils/bot-instance-lock.js", () => ({
  acquireInstanceLock: mocked.acquireInstanceLockMock,
}));

vi.mock("../../src/utils/telegram-conflict-error.js", () => ({
  isTelegramConflictError: mocked.isTelegramConflictErrorMock,
}));

import { startBotApp } from "../../src/app/bootstrap/start-bot-app.js";

function createBot() {
  return {
    api: {
      deleteWebhook: vi.fn().mockResolvedValue(undefined),
      getWebhookInfo: vi.fn().mockResolvedValue({ url: "" }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
    },
    start: vi.fn().mockImplementation(async ({ onStart }) => {
      onStart?.({ username: "test_bot" });
    }),
    stop: vi.fn(),
  };
}

async function flushBackgroundTasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("app/start-bot-app", () => {
  beforeEach(() => {
    mocked.createBotMock.mockReset();
    mocked.cleanupBotRuntimeMock.mockReset();
    mocked.autoRestartStartMock.mockReset();
    mocked.autoRestartStopMock.mockReset();
    mocked.notifyOpencodeReadyIfHealthyMock.mockReset();
    mocked.registerOpenCodeReadyRefreshHandlerMock.mockReset();
    mocked.loadSettingsMock.mockReset();
    mocked.scheduledTaskInitializeMock.mockReset();
    mocked.scheduledTaskShutdownMock.mockReset();
    mocked.reconcileStoredModelSelectionMock.mockReset();
    mocked.clearServiceStateFileMock.mockReset();
    mocked.isServiceChildProcessMock.mockReset();
    mocked.getServiceStateFilePathFromEnvMock.mockReset();
    mocked.loggerInfoMock.mockReset();
    mocked.loggerWarnMock.mockReset();
    mocked.loggerDebugMock.mockReset();
    mocked.loggerErrorMock.mockReset();
    mocked.initializeLoggerMock.mockReset();
    mocked.getLogFilePathMock.mockReset();
    mocked.acquireInstanceLockMock.mockReset();
    mocked.releaseInstanceLockMock.mockReset();
    mocked.isTelegramConflictErrorMock.mockReset();

    mocked.createBotMock.mockReturnValue(createBot());
    mocked.autoRestartStartMock.mockResolvedValue(false);
    mocked.notifyOpencodeReadyIfHealthyMock.mockResolvedValue(false);
    mocked.loadSettingsMock.mockResolvedValue(undefined);
    mocked.scheduledTaskInitializeMock.mockResolvedValue(undefined);
    mocked.reconcileStoredModelSelectionMock.mockResolvedValue(undefined);
    mocked.isServiceChildProcessMock.mockReturnValue(false);
    mocked.initializeLoggerMock.mockResolvedValue(undefined);
    mocked.getLogFilePathMock.mockReturnValue(null);
    mocked.acquireInstanceLockMock.mockResolvedValue({
      status: "acquired",
      release: mocked.releaseInstanceLockMock,
    });
    mocked.releaseInstanceLockMock.mockResolvedValue(undefined);
    mocked.isTelegramConflictErrorMock.mockReturnValue(false);
  });

  it("registers ready refresh and performs startup health notification", async () => {
    await startBotApp();
    await flushBackgroundTasks();

    expect(mocked.registerOpenCodeReadyRefreshHandlerMock).toHaveBeenCalledTimes(1);
    expect(mocked.notifyOpencodeReadyIfHealthyMock).toHaveBeenCalledWith("startup");
  });

  it("runs startup health notification even when auto-restart handled startup", async () => {
    mocked.autoRestartStartMock.mockResolvedValue(true);

    await startBotApp();
    await flushBackgroundTasks();

    expect(mocked.notifyOpencodeReadyIfHealthyMock).toHaveBeenCalledWith("startup");
  });

  it("starts Telegram polling without waiting for OpenCode startup checks", async () => {
    let resolveAutoRestart: (value: boolean) => void = () => undefined;
    mocked.autoRestartStartMock.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveAutoRestart = resolve;
      }),
    );
    const bot = createBot();
    mocked.createBotMock.mockReturnValue(bot);

    await startBotApp();

    expect(bot.start).toHaveBeenCalledTimes(1);
    expect(mocked.notifyOpencodeReadyIfHealthyMock).not.toHaveBeenCalled();

    resolveAutoRestart(false);
    await flushBackgroundTasks();
    expect(mocked.notifyOpencodeReadyIfHealthyMock).toHaveBeenCalledWith("startup");
  });

  it("does not create the bot when another instance owns the lock", async () => {
    const exitError = new Error("process exited");
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw exitError;
    });
    mocked.acquireInstanceLockMock.mockResolvedValue({ status: "duplicate", ownerPid: 42 });

    await expect(startBotApp()).rejects.toBe(exitError);

    expect(exitSpy).toHaveBeenCalledWith(7);
    expect(mocked.createBotMock).not.toHaveBeenCalled();
  });

  it("fails closed when the instance lock cannot be acquired", async () => {
    const lockError = new Error("lock directory is unavailable");
    mocked.acquireInstanceLockMock.mockRejectedValue(lockError);

    await expect(startBotApp()).rejects.toBe(lockError);

    expect(mocked.createBotMock).not.toHaveBeenCalled();
  });

  it("releases the acquired lock when initialization fails before polling", async () => {
    const initializationError = new Error("settings failed");
    mocked.loadSettingsMock.mockRejectedValue(initializationError);

    await expect(startBotApp()).rejects.toBe(initializationError);

    expect(mocked.releaseInstanceLockMock).toHaveBeenCalledTimes(1);
    expect(mocked.createBotMock).not.toHaveBeenCalled();
  });

  it("holds the lock until the polling promise settles", async () => {
    let resolvePolling: () => void = () => undefined;
    const bot = createBot();
    bot.start.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvePolling = resolve;
        }),
    );
    mocked.createBotMock.mockReturnValue(bot);

    const startPromise = startBotApp();
    await vi.waitFor(() => expect(bot.start).toHaveBeenCalledTimes(1));

    expect(mocked.releaseInstanceLockMock).not.toHaveBeenCalled();

    resolvePolling();
    await startPromise;
    expect(mocked.releaseInstanceLockMock).toHaveBeenCalledTimes(1);
  });

  it("exits after releasing the lock when Telegram rejects polling with a conflict", async () => {
    const conflictError = new Error("409 Conflict");
    const exitError = new Error("process exited");
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw exitError;
    });
    let resolveRelease: () => void = () => undefined;
    mocked.isTelegramConflictErrorMock.mockReturnValue(true);
    mocked.createBotMock.mockReturnValue({
      ...createBot(),
      start: vi.fn().mockRejectedValue(conflictError),
    });
    mocked.releaseInstanceLockMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveRelease = resolve;
      }),
    );

    const startPromise = startBotApp();
    await vi.waitFor(() => expect(mocked.isTelegramConflictErrorMock).toHaveBeenCalled());

    expect(exitSpy).not.toHaveBeenCalled();

    resolveRelease();
    await expect(startPromise).rejects.toBe(exitError);
    expect(exitSpy).toHaveBeenCalledWith(7);
    expect(mocked.releaseInstanceLockMock).toHaveBeenCalledTimes(1);

    exitSpy.mockRestore();
  });
});
