interface KeyboardManagerPrivateState {
  state: null;
  api: null;
  chatId: null;
  lastUpdateTime: number;
}

interface PinnedMessageManagerPrivateState {
  api: null;
  chatId: null;
  contextLimit: null;
  updateDebounceTimer: ReturnType<typeof setTimeout> | null;
  onKeyboardUpdateCallback: undefined;
  state: {
    messageId: null;
    chatId: null;
    sessionId: null;
    sessionTitle: string;
    projectName: string;
    projectBranch: string | null;
    tokensUsed: number;
    tokensLimit: number;
    lastUpdated: number;
    changedFiles: Array<{ file: string; additions: number; deletions: number }>;
  };
}

export async function resetSingletonState(): Promise<void> {
  const [
    { questionManager },
    { permissionManager },
    { renameManager },
    { interactionManager },
    { summaryAggregator },
    { keyboardManager },
    { pinnedMessageManager },
    { stopEventListening },
    { __resetSessionDirectoryCacheForTests },
    { __resetMessageMergerForTests },
    { ipRotationManager },
    loggerModule,
  ] = await Promise.all([
    import("../../src/app/managers/question-manager.js"),
    import("../../src/app/managers/permission-manager.js"),
    import("../../src/app/managers/rename-manager.js"),
    import("../../src/app/managers/interaction-manager.js"),
    import("../../src/app/managers/summary-aggregation-manager.js"),
    import("../../src/bot/keyboards/keyboard-manager.js"),
    import("../../src/bot/pinned/pinned-message-manager.js"),
    import("../../src/opencode/events.js"),
    import("../../src/app/services/session-cache-service.js"),
    import("../../src/bot/handlers/message-merger.js"),
    import("../../src/bot/services/ip-rotation-manager.js"),
    import("../../src/utils/logger.js"),
  ]);

  stopEventListening();
  questionManager.clear();
  permissionManager.clear();
  renameManager.clear();
  interactionManager.clear("test_reset");
  summaryAggregator.clear();
  // The aggregate is a TypedEventEmitter; clearing its state does not drop
  // listeners. Stale listeners registered by a previous test (with a null bot
  // context) would otherwise fire on the next test's "complete" event and
  // clear the assistant run out from under it. Drop all listeners here.
  summaryAggregator.removeAllListeners();
  // Many aggregator emissions go through setImmediate (e.g. "thinking").
  // Macrotask callbacks scheduled by the previous test fire after this
  // promise resolves, landing on listeners registered by the next test. Flush
  // the macrotask queue before handing off so no stale emit leaks across the
  // test boundary.
  await new Promise<void>((resolve) => setImmediate(resolve));
  __resetMessageMergerForTests();
  ipRotationManager.__resetForTests();

  const keyboard = keyboardManager as unknown as KeyboardManagerPrivateState;
  keyboard.state = null;
  keyboard.api = null;
  keyboard.chatId = null;
  keyboard.lastUpdateTime = 0;

  const pinned = pinnedMessageManager as unknown as PinnedMessageManagerPrivateState;
  if (pinned.updateDebounceTimer) {
    clearTimeout(pinned.updateDebounceTimer);
  }
  pinned.updateDebounceTimer = null;
  pinned.api = null;
  pinned.chatId = null;
  pinned.contextLimit = null;
  pinned.onKeyboardUpdateCallback = undefined;
  pinned.state = {
    messageId: null,
    chatId: null,
    sessionId: null,
    sessionTitle: "new session",
    projectName: "",
    projectBranch: null,
    tokensUsed: 0,
    tokensLimit: 0,
    lastUpdated: 0,
    changedFiles: [],
  };

  __resetSessionDirectoryCacheForTests();

  if (
    "__resetLoggerForTests" in loggerModule &&
    typeof loggerModule.__resetLoggerForTests === "function"
  ) {
    loggerModule.__resetLoggerForTests();
  }
}
