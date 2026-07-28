import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";

interface CompactProgressState {
  sessionId: string;
  messageId: number | null;
  latestText: string;
  toolCallIds: Set<string>;
  filePaths: Set<string>;
  agentRunning: number;
  agentCompleted: number;
  agentError: number;
  timer: ReturnType<typeof setTimeout> | null;
  task: Promise<boolean>;
  cancelled: boolean;
}

export interface CompactProgressStreamerOptions {
  throttleMs: number;
  autoDeleteDoneAfterMs?: number;
  sendText: (sessionId: string, text: string) => Promise<number>;
  editText: (sessionId: string, messageId: number, text: string) => Promise<void>;
  deleteText?: (sessionId: string, messageId: number) => Promise<void>;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createInitialState(sessionId: string): CompactProgressState {
  return {
    sessionId,
    messageId: null,
    latestText: "",
    toolCallIds: new Set(),
    filePaths: new Set(),
    agentRunning: 0,
    agentCompleted: 0,
    agentError: 0,
    timer: null,
    task: Promise.resolve(true),
    cancelled: false,
  };
}

export class CompactProgressStreamer {
  private readonly states = new Map<string, CompactProgressState>();
  private readonly throttleMs: number;
  private readonly autoDeleteDoneAfterMs: number;
  private readonly sendText: CompactProgressStreamerOptions["sendText"];
  private readonly editText: CompactProgressStreamerOptions["editText"];
  private readonly deleteText: CompactProgressStreamerOptions["deleteText"];

  constructor({
    throttleMs,
    autoDeleteDoneAfterMs,
    sendText,
    editText,
    deleteText,
  }: CompactProgressStreamerOptions) {
    this.throttleMs = throttleMs;
    this.autoDeleteDoneAfterMs = autoDeleteDoneAfterMs ?? 0;
    this.sendText = sendText;
    this.editText = editText;
    this.deleteText = deleteText;
  }

  updateActivity(sessionId: string, activity: string): void {
    this.updateActivityState(sessionId, activity, true);
  }

  updateThinking(sessionId: string): void {
    this.updateActivityState(sessionId, t("progress.compact.thinking"), false);
  }

  updateResponding(sessionId: string): void {
    this.updateActivity(sessionId, t("progress.compact.responding"));
  }

  updateAgentActivity(sessionId: string): void {
    const state = this.getOrCreateState(sessionId);

    const prefix = this.getAgentPrefix(state);
    if (!prefix) {
      return;
    }

    const text = prefix.trimEnd();
    state.latestText = t("progress.compact.activity", {
      header: t("progress.compact.working_header"),
      activity: text,
    });
    this.ensureTimer(state);
  }

  updateWaitingForQuestion(sessionId: string): void {
    this.updateActivity(sessionId, t("progress.compact.waiting_question"));
  }

  updateWaitingForPermission(sessionId: string): void {
    this.updateActivity(sessionId, t("progress.compact.waiting_permission"));
  }

  updateAgentCount(
    sessionId: string,
    running: number,
    completed: number,
    error: number,
  ): void {
    const state = this.getOrCreateState(sessionId);

    state.agentRunning = running;
    state.agentCompleted = completed;
    state.agentError = error;

    // If no compact message exists yet and agents are present, trigger display
    if (state.messageId === null && (running > 0 || completed > 0 || error > 0)) {
      const prefix = this.getAgentPrefix(state);
      if (prefix) {
        state.latestText = t("progress.compact.activity", {
          header: t("progress.compact.working_header"),
          activity: prefix.trimEnd(),
        });
        this.ensureTimer(state);
      }
    }
  }

  private getAgentPrefix(state: CompactProgressState): string {
    if (state.agentRunning === 0 && state.agentCompleted === 0 && state.agentError === 0) {
      return "";
    }

    const parts: string[] = [];
    if (state.agentRunning > 0) parts.push(`${state.agentRunning}⏳`);
    if (state.agentCompleted > 0) parts.push(`${state.agentCompleted}✅`);
    if (state.agentError > 0) parts.push(`${state.agentError}❌`);
    return `🧩${parts.join("·")}  `;
  }

  addToolCall(sessionId: string, callId: string): void {
    if (!sessionId || !callId) {
      return;
    }

    this.states.get(sessionId)?.toolCallIds.add(callId);
  }

  addFileChange(sessionId: string, filePath: string): void {
    const normalizedPath = filePath.trim();
    if (!sessionId || !normalizedPath) {
      return;
    }

    this.states.get(sessionId)?.filePaths.add(normalizedPath);
  }

  async finalize(sessionId: string): Promise<void> {
    const state = this.states.get(sessionId);
    if (!state) {
      return;
    }

    const agentPrefix = this.getAgentPrefix(state);
    state.latestText = t("progress.compact.done", {
      header: agentPrefix
        ? `${t("progress.compact.finished_header")}  ${agentPrefix.trimEnd()}`
        : t("progress.compact.finished_header"),
      tools: state.toolCallIds.size,
      files: state.filePaths.size,
    });

    this.clearTimer(state);
    await state.task.catch(() => false);

    await this.syncState(state, "finalize");

    if (this.autoDeleteDoneAfterMs > 0 && state.messageId !== null) {
      const sid = sessionId;
      const mid = state.messageId;
      setTimeout(() => {
        this.deleteText?.(sid, mid).catch(() => {});
      }, this.autoDeleteDoneAfterMs);
    }

    this.cancelState(state);
    this.states.delete(sessionId);
  }

  clearSession(sessionId: string, reason: string): void {
    const state = this.states.get(sessionId);
    if (!state) {
      return;
    }

    this.clearTimer(state);
    this.cancelState(state);
    this.states.delete(sessionId);
    logger.debug(`[CompactProgress] Cleared session: session=${sessionId}, reason=${reason}`);
  }

  clearAll(reason: string): void {
    for (const state of this.states.values()) {
      this.clearTimer(state);
      this.cancelState(state);
    }
    this.states.clear();
    logger.debug(`[CompactProgress] Cleared all sessions: reason=${reason}`);
  }

  private getOrCreateState(sessionId: string): CompactProgressState {
    const existing = this.states.get(sessionId);
    if (existing) {
      return existing;
    }

    const state = createInitialState(sessionId);
    this.states.set(sessionId, state);
    return state;
  }

  private updateActivityState(sessionId: string, activity: string, createIfMissing: boolean): void {
    const normalizedActivity = activity.trim();
    if (!sessionId || !normalizedActivity) {
      return;
    }

    const state = createIfMissing ? this.getOrCreateState(sessionId) : this.states.get(sessionId);
    if (!state) {
      return;
    }

    const agentPrefix = this.getAgentPrefix(state);
    const activityText = agentPrefix
      ? `${agentPrefix}${normalizedActivity}`
      : normalizedActivity;
    state.latestText = t("progress.compact.activity", {
      header: t("progress.compact.working_header"),
      activity: activityText,
    });
    this.ensureTimer(state);
  }

  private ensureTimer(state: CompactProgressState): void {
    if (state.cancelled || state.timer) {
      return;
    }

    if (this.throttleMs <= 0) {
      state.task = this.enqueueTask(state, () => this.syncState(state, "immediate"));
      return;
    }

    state.timer = setTimeout(() => {
      state.timer = null;
      state.task = this.enqueueTask(state, () => this.syncState(state, "throttle"));
    }, this.throttleMs);
  }

  private enqueueTask(
    state: CompactProgressState,
    task: () => Promise<boolean>,
  ): Promise<boolean> {
    const nextTask = state.task
      .catch(() => false)
      .then(async () => {
        if (state.cancelled) {
          return false;
        }
        return task();
      });
    state.task = nextTask;
    return nextTask;
  }

  private async syncState(state: CompactProgressState, reason: string): Promise<boolean> {
    const text = state.latestText.trim();
    if (!text || state.cancelled) {
      return false;
    }

    try {
      if (state.messageId === null) {
        state.messageId = await this.sendText(state.sessionId, text);
      } else {
        await this.editText(state.sessionId, state.messageId, text);
      }

      logger.debug(
        `[CompactProgress] Synced progress message: session=${state.sessionId}, reason=${reason}`,
      );
      return true;
    } catch (error) {
      logger.error(
        `[CompactProgress] Failed to sync progress message: session=${state.sessionId}, reason=${reason}, error=${getErrorMessage(error)}`,
        error,
      );
      return false;
    }
  }

  private clearTimer(state: CompactProgressState): void {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  private cancelState(state: CompactProgressState): void {
    state.cancelled = true;
  }
}
