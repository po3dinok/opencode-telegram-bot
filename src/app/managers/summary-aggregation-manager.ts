import { Event } from "@opencode-ai/sdk/v2";
import type { Bot } from "grammy";
import type { CodeFileData } from "../formatters/summary-formatter.js";
import { normalizePathForDisplay, prepareCodeFile } from "../formatters/summary-formatter.js";
import type { Question } from "../types/question.js";
import type { PermissionRequest } from "../types/permission.js";
import type { FileChange } from "../types/summary.js";
import { logger } from "../../utils/logger.js";
import { getCurrentProject } from "../stores/settings-store.js";
import { saveSubagentSnapshot, clearSubagentSnapshot } from "./subagent-snapshot.js";
import {
  TypedEventEmitter,
  type SummaryInfo,
  type MessageCompletionInfo,
  type ThinkingSection,
  type ThinkingUpdate,
  type ToolInfo,
  type ToolFileInfo,
  type TokensInfo,
  type SubagentStatus,
  type SubagentInfo,
  type SessionRetryInfo,
  type TextMessageState,
  type MessagePartDeltaEventRaw,
  normalizeSnapshotValue,
  extractFirstUpdatedFileFromTitle,
  countDiffChangesFromText,
} from "./summary-aggregator-types.js";
import { TextMessageTracker } from "./text-message-tracker.js";
import { ThinkingTracker } from "./thinking-tracker.js";

interface PreparedToolFileContext {
  fileData: CodeFileData | null;
  fileChange: FileChange | null;
}

interface SubagentState extends SubagentInfo {
  hasSubtaskMetadata: boolean;
  hasTaskToolMetadata: boolean;
  hasSessionTitleMetadata: boolean;
  createdAt: number;
}

export type SummaryAggregatorEvents = {
  complete: [
    sessionId: string,
    messageId: string,
    messageText: string,
    completionInfo: MessageCompletionInfo,
  ];
  partial: [sessionId: string, messageId: string, messageText: string];
  externalUserInput: [sessionId: string, messageId: string, messageText: string];
  tool: [toolInfo: ToolInfo];
  rootToolUpdate: [toolInfo: ToolInfo];
  toolFile: [fileInfo: ToolFileInfo];
  question: [questions: Question[], requestID: string, sessionId: string];
  questionError: [];
  thinking: [update: ThinkingUpdate];
  thinkingFinished: [sessionId: string, messageId: string];
  tokens: [tokens: TokensInfo, isCompleted: boolean];
  cost: [cost: number];
  subagent: [sessionId: string, subagents: SubagentInfo[]];
  sessionCompacted: [sessionId: string, directory: string];
  sessionError: [sessionId: string, message: string];
  sessionRetry: [retryInfo: SessionRetryInfo];
  sessionIdle: [sessionId: string];
  permission: [request: PermissionRequest];
  sessionDiff: [sessionId: string, diffs: FileChange[]];
  fileChange: [change: FileChange];
  cleared: [];
};

class SummaryAggregator extends TypedEventEmitter<SummaryAggregatorEvents> {
  private currentSessionId: string | null = null;
  private messages: Map<string, { role: string }> = new Map();
  private messageCount = 0;
  private lastUpdated = 0;
  private processedToolStates: Set<string> = new Set();
  private deliveredExternalUserMessageIds: Set<string> = new Set();
  private bot: Bot | null = null;
  private chatId: number | null = null;
  private typingTimer: ReturnType<typeof setInterval> | null = null;
  private typingIndicatorEnabled = true;
  private lastTypingErrorTs = 0;
  private readonly TYPING_ERROR_COOLDOWN_MS = 30_000;
  private trackedSessionParents: Map<string, string | null> = new Map();
  private subagentStates: Map<string, SubagentState> = new Map();
  private subagentOrder: string[] = [];
  private subagentCardIdBySessionId: Map<string, string> = new Map();
  private pendingSubagentCardIdsByParent: Map<string, string[]> = new Map();
  private pendingChildSessionIdsByParent: Map<string, string[]> = new Map();
  private fallbackSubagentCardIdsByParent: Map<string, string[]> = new Map();
  private lastSubagentSnapshot = "";

  private textTracker = new TextMessageTracker();
  private thinkingTracker = new ThinkingTracker();

  setBotAndChatId(bot: Bot, chatId: number): void {
    this.bot = bot;
    this.chatId = chatId;
  }

  setTypingIndicatorEnabled(enabled: boolean): void {
    this.typingIndicatorEnabled = enabled;

    if (!enabled) {
      this.stopTypingIndicator();
    }
  }

  private startTypingIndicator(): void {
    if (!this.typingIndicatorEnabled) {
      return;
    }

    if (this.typingTimer) {
      return;
    }

    const sendTyping = () => {
      if (!this.bot || !this.chatId) {
        return;
      }

      // If a recent sendChatAction failed due to a network issue,
      // back off for TYPING_ERROR_COOLDOWN_MS to avoid hammering the proxy
      const timeSinceLastError = Date.now() - this.lastTypingErrorTs;
      if (timeSinceLastError < this.TYPING_ERROR_COOLDOWN_MS) {
        return;
      }

      this.bot.api.sendChatAction(this.chatId, "typing").catch((err) => {
        logger.error("Failed to send typing action:", err);
        this.lastTypingErrorTs = Date.now();
      });
    };

    sendTyping();
    this.typingTimer = setInterval(sendTyping, 4000);
  }

  stopTypingIndicator(): void {
    if (this.typingTimer) {
      clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
  }

  processEvent(event: Event): void {
    const eventType = (event as unknown as { type: string }).type;

    if (eventType === "message.part.delta") {
      this.handleMessagePartDelta(event as unknown as MessagePartDeltaEventRaw);
      return;
    }

    if (eventType === "server.heartbeat") {
      logger.debug("[Aggregator] Heartbeat received");
      return;
    }

    // Log all question-related events for debugging
    if (event.type.startsWith("question.")) {
      logger.info(
        `[Aggregator] Question event: ${event.type}`,
        JSON.stringify(event.properties, null, 2),
      );
    }

    // Log all session-related events for debugging
    if (event.type.startsWith("session.")) {
      logger.debug(
        `[Aggregator] Session event: ${event.type}`,
        JSON.stringify(event.properties, null, 2),
      );
    }

    switch (event.type) {
      case "session.created":
      case "session.updated":
        this.handleSessionCreatedOrUpdated(event);
        break;
      case "message.updated":
        this.handleMessageUpdated(event);
        break;
      case "message.part.updated":
        this.handleMessagePartUpdated(event);
        break;
      case "session.status":
        this.handleSessionStatus(event);
        break;
      case "session.idle":
        this.handleSessionIdle(event);
        break;
      case "session.compacted":
        this.handleSessionCompacted(event);
        break;
      case "session.error":
        this.handleSessionError(event);
        break;
      case "question.asked":
        this.handleQuestionAsked(event);
        break;
      case "question.replied":
        logger.info(`[Aggregator] Question replied: requestID=${event.properties.requestID}`);
        break;
      case "question.rejected":
        logger.info(`[Aggregator] Question rejected: requestID=${event.properties.requestID}`);
        break;
      case "session.diff":
        this.handleSessionDiff(event);
        break;
      case "permission.asked":
        this.handlePermissionAsked(event);
        break;
      case "permission.replied":
        logger.info(`[Aggregator] Permission replied: requestID=${event.properties.requestID}`);
        break;
      default:
        logger.debug(`[Aggregator] Unhandled event type: ${event.type}`);
        break;
    }
  }

  setSession(sessionId: string): void {
    if (this.currentSessionId !== sessionId) {
      this.clear();
      this.currentSessionId = sessionId;
      this.trackedSessionParents.set(sessionId, null);
    }
  }

  /**
   * Recover child sessions from API data after a restart.
   * Takes an array of child sessions (fetched from session.children API) and
   * tracks any that aren't already known, enriching each from its session title.
   * Safe to call when no session is set — returns immediately.
   */
  recoverChildSessions(children: Array<{ id: string; title?: string }>): void {
    if (!this.currentSessionId) {
      return;
    }

    let changed = false;

    for (const child of children) {
      if (!child.id || child.id === this.currentSessionId) {
        continue;
      }

      if (!this.trackedSessionParents.has(child.id)) {
        this.trackChildSession(child.id, this.currentSessionId);
        changed = true;
      }

      const subagent = this.getOrCreateSubagentForSession(child.id);
      this.enrichSubagentFromSessionTitle(subagent, child.title);
    }

    if (changed) {
      this.emitSubagentState();
    }
  }

  clear(): void {
    this.stopTypingIndicator();
    this.currentSessionId = null;
    this.textTracker.clear();
    this.thinkingTracker.clear();
    this.messages.clear();
    this.processedToolStates.clear();
    this.deliveredExternalUserMessageIds.clear();
    this.trackedSessionParents.clear();
    this.subagentStates.clear();
    this.subagentOrder = [];
    this.subagentCardIdBySessionId.clear();
    this.pendingSubagentCardIdsByParent.clear();
    this.pendingChildSessionIdsByParent.clear();
    this.fallbackSubagentCardIdsByParent.clear();
    this.lastSubagentSnapshot = "";
    // Clear persisted subagent snapshot
    clearSubagentSnapshot().catch(() => {});
    this.messageCount = 0;
    this.lastUpdated = 0;

    this.emit("cleared");
  }

  private isTrackedChildSession(sessionId: string): boolean {
    return this.trackedSessionParents.has(sessionId) && sessionId !== this.currentSessionId;
  }

  /** Returns true if the given session ID is a tracked child session AND is currently focused via subagent navigation. */
  private isFocusedSubagentSession(_sessionId: string): boolean {
    return false;
  }

  /**
   * Public check: is this session a tracked subagent (child) of the current root session?
   */
  isSubagentSession(sessionId: string): boolean {
    return this.isTrackedChildSession(sessionId);
  }

  private getQueue(map: Map<string, string[]>, parentSessionId: string): string[] {
    const existing = map.get(parentSessionId);
    if (existing) {
      return existing;
    }

    const queue: string[] = [];
    map.set(parentSessionId, queue);
    return queue;
  }

  private dequeue(map: Map<string, string[]>, parentSessionId: string): string | undefined {
    const queue = map.get(parentSessionId);
    if (!queue || queue.length === 0) {
      return undefined;
    }

    const value = queue.shift();
    if (queue.length === 0) {
      map.delete(parentSessionId);
    }

    return value;
  }

  private removeFromQueue(
    map: Map<string, string[]>,
    parentSessionId: string,
    value: string,
  ): void {
    const queue = map.get(parentSessionId);
    if (!queue) {
      return;
    }

    const index = queue.indexOf(value);
    if (index >= 0) {
      queue.splice(index, 1);
    }

    if (queue.length === 0) {
      map.delete(parentSessionId);
    }
  }

  private emitSubagentState(): void {
    if (!this.currentSessionId || this.subagentOrder.length === 0) {
      return;
    }

    const subagents = this.subagentOrder
      .map((cardId) => this.subagentStates.get(cardId))
      .filter((state): state is SubagentState => Boolean(state))
      .map((state) => ({
        cardId: state.cardId,
        sessionId: state.sessionId,
        parentSessionId: state.parentSessionId,
        agent: state.agent,
        description: state.description,
        prompt: state.prompt,
        command: state.command,
        status: state.status,
        providerID: state.providerID,
        modelID: state.modelID,
        tokens: { ...state.tokens },
        cost: state.cost,
        currentTool: state.currentTool,
        currentToolInput: state.currentToolInput ? { ...state.currentToolInput } : undefined,
        currentToolTitle: state.currentToolTitle,
        terminalMessage: state.terminalMessage,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
      }));

    const snapshot = JSON.stringify(
      subagents.map((subagent) => ({
        cardId: subagent.cardId,
        sessionId: subagent.sessionId,
        parentSessionId: subagent.parentSessionId,
        agent: subagent.agent,
        description: subagent.description,
        prompt: subagent.prompt,
        command: subagent.command,
        status: subagent.status,
        providerID: subagent.providerID,
        modelID: subagent.modelID,
        tokens: subagent.tokens,
        cost: subagent.cost,
        currentTool: subagent.currentTool,
        currentToolInput: normalizeSnapshotValue(subagent.currentToolInput),
        currentToolTitle: subagent.currentToolTitle,
        terminalMessage: subagent.terminalMessage,
      })),
    );

    if (snapshot === this.lastSubagentSnapshot) {
      return;
    }

    this.lastSubagentSnapshot = snapshot;

    this.emit("subagent", this.currentSessionId, subagents);

    // Persist minimal snapshot for crash recovery
    const persistEntries = this.subagentOrder
      .map((cardId) => {
        const st = this.subagentStates.get(cardId);
        if (!st) return null;
        return {
          cardId: st.cardId,
          description: st.description || st.prompt || st.command || "",
          status: st.status,
          currentTool: st.currentTool,
          createdAt: st.createdAt,
          updatedAt: st.updatedAt,
          terminalMessage: st.terminalMessage,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
    void saveSubagentSnapshot(this.currentSessionId, persistEntries);
  }

  private createSubagentState(
    parentSessionId: string,
    sessionId: string | null,
    cardId: string = `subagent-${parentSessionId}-${Date.now()}-${this.subagentOrder.length}`,
  ): SubagentState {
    const state: SubagentState = {
      cardId,
      sessionId,
      parentSessionId,
      agent: "",
      description: "",
      prompt: "",
      status: "pending",
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
      cost: 0,
      terminalMessage: undefined,
      updatedAt: Date.now(),
      hasSubtaskMetadata: false,
      hasTaskToolMetadata: false,
      hasSessionTitleMetadata: false,
      createdAt: Date.now(),
    };

    this.subagentStates.set(cardId, state);
    this.subagentOrder.push(cardId);
    if (sessionId) {
      this.subagentCardIdBySessionId.set(sessionId, cardId);
    }
    return state;
  }

  private enrichSubagentFromSubtask(
    state: SubagentState,
    details: { agent: string; description: string; prompt: string; command?: string },
  ): void {
    state.agent = details.agent || state.agent;
    state.description = details.description || details.prompt || state.description;
    state.prompt = details.prompt;
    state.command = details.command;
    state.hasSubtaskMetadata = true;
    state.updatedAt = Date.now();
  }

  private enrichSubagentFromTaskTool(
    state: SubagentState,
    details: {
      agent?: string;
      description?: string;
      prompt?: string;
      command?: string;
    },
  ): void {
    const nextDescription = details.description?.trim() || details.prompt?.trim();
    if (details.agent?.trim()) {
      state.agent = details.agent.trim();
    }
    if (nextDescription) {
      state.description = nextDescription;
    }
    if (details.prompt?.trim()) {
      state.prompt = details.prompt.trim();
    }
    if (details.command?.trim()) {
      state.command = details.command.trim();
    }
    state.hasTaskToolMetadata = true;
    state.updatedAt = Date.now();
  }

  private enrichSubagentFromSessionTitle(state: SubagentState, title?: string): void {
    const trimmedTitle = title?.trim();
    if (!trimmedTitle) {
      return;
    }

    const match = trimmedTitle.match(/^(.*?)(?:\s+\(@([^\s)]+)\s+subagent\))?$/i);
    const rawDescription = match?.[1]?.trim() || trimmedTitle;
    const rawAgent = match?.[2]?.trim();

    if (rawDescription) {
      state.description = rawDescription;
    }

    if (rawAgent) {
      state.agent = rawAgent.replace(/^@/, "");
    }

    state.hasSessionTitleMetadata = true;
    state.updatedAt = Date.now();
  }

  private attachSessionToSubagent(cardId: string, sessionId: string): void {
    const state = this.subagentStates.get(cardId);
    if (!state) {
      return;
    }

    state.sessionId = sessionId;
    state.updatedAt = Date.now();
    this.subagentCardIdBySessionId.set(sessionId, cardId);
    this.removeFromQueue(this.pendingSubagentCardIdsByParent, state.parentSessionId, cardId);
  }

  private findPendingSubagentWithoutSession(): SubagentState | null {
    for (const cardId of this.subagentOrder) {
      const state = this.subagentStates.get(cardId);
      if (state && !state.sessionId) {
        return state;
      }
    }

    return null;
  }

  private attachUnknownSessionToPendingSubagent(sessionId: string): boolean {
    const pendingState = this.findPendingSubagentWithoutSession();
    if (!pendingState) {
      return false;
    }

    this.trackedSessionParents.set(sessionId, pendingState.parentSessionId);
    this.attachSessionToSubagent(pendingState.cardId, sessionId);
    this.removeFromQueue(
      this.pendingChildSessionIdsByParent,
      pendingState.parentSessionId,
      sessionId,
    );
    this.emitSubagentState();
    return true;
  }

  private findNextSubagentForTaskTool(parentSessionId: string): SubagentState | null {
    for (const cardId of this.subagentOrder) {
      const state = this.subagentStates.get(cardId);
      if (state && state.parentSessionId === parentSessionId && !state.hasTaskToolMetadata) {
        return state;
      }
    }

    return null;
  }

  private updateSubagentFromTaskTool(
    parentSessionId: string,
    input?: { [key: string]: unknown },
  ): void {
    const subagent = this.findNextSubagentForTaskTool(parentSessionId);
    if (!subagent || !input) {
      return;
    }

    const description = typeof input.description === "string" ? input.description : undefined;
    const prompt = typeof input.prompt === "string" ? input.prompt : undefined;
    const agent = typeof input.subagent_type === "string" ? input.subagent_type : undefined;
    const command = typeof input.command === "string" ? input.command : undefined;

    if (!description && !prompt && !agent && !command) {
      return;
    }

    this.enrichSubagentFromTaskTool(subagent, { agent, description, prompt, command });
    this.emitSubagentState();
  }

  private getOrCreateSubagentForSession(sessionId: string): SubagentState {
    const existingCardId = this.subagentCardIdBySessionId.get(sessionId);
    if (existingCardId) {
      return this.subagentStates.get(existingCardId)!;
    }

    const parentSessionId =
      this.trackedSessionParents.get(sessionId) ?? this.currentSessionId ?? sessionId;
    this.removeFromQueue(this.pendingChildSessionIdsByParent, parentSessionId, sessionId);
    const state = this.createSubagentState(parentSessionId, sessionId);
    this.getQueue(this.fallbackSubagentCardIdsByParent, parentSessionId).push(state.cardId);
    return state;
  }

  private registerSubtaskPart(
    parentSessionId: string,
    partId: string,
    agent: string,
    description: string,
    prompt: string,
    command?: string,
  ): void {
    const fallbackCardId = this.dequeue(this.fallbackSubagentCardIdsByParent, parentSessionId);
    if (fallbackCardId) {
      const fallbackState = this.subagentStates.get(fallbackCardId);
      if (fallbackState) {
        this.enrichSubagentFromSubtask(fallbackState, { agent, description, prompt, command });
        this.emitSubagentState();
        return;
      }
    }

    const state = this.createSubagentState(
      parentSessionId,
      null,
      `subtask-${parentSessionId}-${partId}`,
    );
    this.enrichSubagentFromSubtask(state, { agent, description, prompt, command });

    const pendingChildSessionId = this.dequeue(
      this.pendingChildSessionIdsByParent,
      parentSessionId,
    );
    if (pendingChildSessionId) {
      this.attachSessionToSubagent(state.cardId, pendingChildSessionId);
    } else {
      this.getQueue(this.pendingSubagentCardIdsByParent, parentSessionId).push(state.cardId);
    }

    this.emitSubagentState();
  }

  private trackChildSession(sessionId: string, parentSessionId: string): void {
    this.trackedSessionParents.set(sessionId, parentSessionId);

    const pendingCardId = this.dequeue(this.pendingSubagentCardIdsByParent, parentSessionId);
    if (pendingCardId) {
      this.attachSessionToSubagent(pendingCardId, sessionId);
      this.emitSubagentState();
      return;
    }

    this.getQueue(this.pendingChildSessionIdsByParent, parentSessionId).push(sessionId);
  }

  private handleSessionCreatedOrUpdated(
    event: Event & {
      type: "session.created" | "session.updated";
    },
  ): void {
    if (!this.currentSessionId) {
      return;
    }

    const { info } = event.properties;
    if (!info.parentID) {
      return;
    }

    if (!this.trackedSessionParents.has(info.parentID)) {
      return;
    }

    if (info.id === this.currentSessionId) {
      return;
    }

    if (!this.trackedSessionParents.has(info.id)) {
      this.trackChildSession(info.id, info.parentID);
    }

    const subagent = this.getOrCreateSubagentForSession(info.id);
    this.enrichSubagentFromSessionTitle(subagent, info.title);
    this.emitSubagentState();
  }

  private updateSubagentFromAssistantMessage(info: {
    sessionID: string;
    providerID?: string;
    modelID?: string;
    agent?: string;
    tokens?: {
      input: number;
      output: number;
      reasoning: number;
      cache?: { read: number; write: number };
    };
    cost?: number;
  }): void {
    const subagent = this.getOrCreateSubagentForSession(info.sessionID);
    if (info.agent) {
      subagent.agent = info.agent;
    }
    if (info.providerID) {
      subagent.providerID = info.providerID;
    }
    if (info.modelID) {
      subagent.modelID = info.modelID;
    }
    if (info.tokens) {
      subagent.tokens = {
        input: info.tokens.input,
        output: info.tokens.output,
        reasoning: info.tokens.reasoning,
        cacheRead: info.tokens.cache?.read || 0,
        cacheWrite: info.tokens.cache?.write || 0,
      };
    }
    if (typeof info.cost === "number") {
      subagent.cost = info.cost;
    }
    subagent.updatedAt = Date.now();
    this.emitSubagentState();
  }

  private updateSubagentToolState(
    sessionId: string,
    state: { [key: string]: unknown },
    tool: string,
    input?: { [key: string]: unknown },
    title?: string,
  ): void {
    const subagent = this.getOrCreateSubagentForSession(sessionId);
    const status = "status" in state ? state.status : undefined;

    if (status === "running") {
      subagent.status = "running";
      subagent.terminalMessage = undefined;
    }

    if (status === "pending" && subagent.status === "pending") {
      subagent.status = "pending";
      subagent.terminalMessage = undefined;
    }

    subagent.currentTool = tool;
    subagent.currentToolInput = input ? { ...input } : undefined;
    subagent.currentToolTitle = title;
    subagent.updatedAt = Date.now();
    this.emitSubagentState();
  }

  private updateSubagentStepStart(sessionId: string, snapshot?: string): void {
    const subagent = this.getOrCreateSubagentForSession(sessionId);
    subagent.status = "running";
    subagent.terminalMessage = undefined;
    subagent.currentTool = undefined;
    subagent.currentToolInput = undefined;
    subagent.currentToolTitle = snapshot?.trim() || subagent.currentToolTitle;
    subagent.updatedAt = Date.now();
    this.emitSubagentState();
  }

  private updateSubagentStepFinish(
    sessionId: string,
    tokens: {
      input: number;
      output: number;
      reasoning: number;
      cache: { read: number; write: number };
    },
    cost: number,
    snapshot?: string,
  ): void {
    const subagent = this.getOrCreateSubagentForSession(sessionId);
    subagent.status = "running";
    subagent.terminalMessage = undefined;
    subagent.tokens = {
      input: tokens.input,
      output: tokens.output,
      reasoning: tokens.reasoning,
      cacheRead: tokens.cache.read,
      cacheWrite: tokens.cache.write,
    };
    subagent.cost += cost;
    if (snapshot?.trim()) {
      subagent.currentToolTitle = snapshot.trim();
    }
    subagent.updatedAt = Date.now();
    this.emitSubagentState();
  }

  private setSubagentTerminalStatus(
    sessionId: string,
    status: Extract<SubagentStatus, "completed" | "error">,
    terminalMessage?: string,
  ): void {
    const cardId = this.subagentCardIdBySessionId.get(sessionId);
    if (!cardId) {
      return;
    }

    const subagent = this.subagentStates.get(cardId);
    if (!subagent) {
      return;
    }

    subagent.status = status;
    subagent.currentTool = undefined;
    subagent.currentToolInput = undefined;
    subagent.currentToolTitle = undefined;
    subagent.terminalMessage = terminalMessage?.trim() || undefined;
    subagent.updatedAt = Date.now();
    this.emitSubagentState();
  }

  private handleMessageUpdated(
    event: Event & {
      type: "message.updated";
    },
  ): void {
    const { info } = event.properties;

    if (
      info.sessionID !== this.currentSessionId &&
      !this.trackedSessionParents.has(info.sessionID) &&
      info.role === "assistant"
    ) {
      this.attachUnknownSessionToPendingSubagent(info.sessionID);
    }

    if (this.isTrackedChildSession(info.sessionID)) {
      if (info.role === "assistant") {
        const assistantInfo = info as {
          sessionID: string;
          providerID?: string;
          modelID?: string;
          agent?: string;
          tokens?: {
            input: number;
            output: number;
            reasoning: number;
            cache: { read: number; write: number };
          };
          cost?: number;
        };
        this.updateSubagentFromAssistantMessage(assistantInfo);
      }

      // If this subagent is not focused, stop processing here
      if (!this.isFocusedSubagentSession(info.sessionID)) {
        return;
      }
      // Focused subagent: fall through to normal message processing
    }

    if (info.sessionID !== this.currentSessionId && !this.isFocusedSubagentSession(info.sessionID)) {
      return;
    }

    const messageID = info.id;

    this.messages.set(messageID, { role: info.role });

    if (info.role === "user") {
      this.emitExternalUserInputIfReady(info.sessionID, messageID);
      return;
    }

    if (info.role === "assistant") {
      const isNewMessage = !this.textTracker.hasMessageState(messageID);
      if (isNewMessage) {
        this.messageCount++;
        this.startTypingIndicator();
      }

      const textState = this.textTracker.getOrCreateTextMessageState(messageID);

      const assistantMessage = info as {
        agent?: string;
        providerID?: string;
        modelID?: string;
        time?: { created: number; completed?: number };
      };
      const time = assistantMessage.time;
      const isCompleted = Boolean(time?.completed);
      const messageText = this.textTracker.getCombinedMessageText(messageID);

      if (!isCompleted && textState.optimisticUpdateCount === 1) {
        this.emitPartialText(info.sessionID, messageID, messageText);
      }

      // Extract and report tokens for EVERY message.updated with token data
      // (both intermediate and completed). This keeps keyboard context in sync.
      const assistantInfo = info as {
        tokens?: {
          input: number;
          output: number;
          reasoning: number;
          cache: { read: number; write: number };
        };
        cost?: number;
      };

      if (assistantInfo.tokens) {
        const tokens: TokensInfo = {
          input: assistantInfo.tokens.input,
          output: assistantInfo.tokens.output,
          reasoning: assistantInfo.tokens.reasoning,
          cacheRead: assistantInfo.tokens.cache?.read || 0,
          cacheWrite: assistantInfo.tokens.cache?.write || 0,
        };
        logger.debug(
          `[Aggregator] Tokens: input=${tokens.input}, output=${tokens.output}, reasoning=${tokens.reasoning}, cacheRead=${tokens.cacheRead}, cacheWrite=${tokens.cacheWrite}, completed=${isCompleted}`,
        );
        // Call synchronously so keyboardManager is updated before onComplete sends the reply
        this.emit("tokens", tokens, isCompleted);
      }

      if (isCompleted) {
        const finalText = messageText;

        logger.debug(
          `[Aggregator] Message part completed: messageId=${messageID}, textLength=${finalText.length}, totalParts=${textState.orderedPartIds.length}, session=${this.currentSessionId}`,
        );

        // Extract and report cost
        if (assistantInfo.cost !== undefined) {
          logger.debug(`[Aggregator] Cost: $${assistantInfo.cost.toFixed(2)}`);
          this.emit("cost", assistantInfo.cost);
        }

        if (finalText.length > 0) {
          this.emit("complete", info.sessionID, messageID, finalText, {
            agent: assistantMessage.agent,
            providerID: assistantMessage.providerID,
            modelID: assistantMessage.modelID,
            createdAt: time?.created,
            completedAt: time?.completed,
          });
        }

        this.cleanupCompletedMessage(messageID);

        logger.debug(
          `[Aggregator] Message completed cleanup: remaining messages=${this.textTracker.hasActiveMessage() ? "some" : "0"}`,
        );
      }

      this.lastUpdated = Date.now();
    }
  }

  private handleMessagePartUpdated(
    event: Event & {
      type: "message.part.updated";
    },
  ): void {
    const { part } = event.properties;

    if (
      part.sessionID !== this.currentSessionId &&
      !this.trackedSessionParents.has(part.sessionID) &&
      part.type !== "subtask"
    ) {
      this.attachUnknownSessionToPendingSubagent(part.sessionID);
    }

    const isCurrentRootSession = part.sessionID === this.currentSessionId;
    const isTrackedChildSession = this.isTrackedChildSession(part.sessionID);

    if (!isCurrentRootSession && !isTrackedChildSession) {
      return;
    }

    if (part.type === "subtask") {
      this.registerSubtaskPart(
        part.sessionID,
        part.id,
        part.agent,
        part.description,
        part.prompt,
        part.command,
      );
      this.lastUpdated = Date.now();
      return;
    }

    if (isTrackedChildSession) {
      if (part.type === "tool") {
        const state = part.state;
        const input = "input" in state ? (state.input as { [key: string]: unknown }) : undefined;
        const title = "title" in state ? state.title : undefined;
        this.updateSubagentToolState(part.sessionID, state, part.tool, input, title);
      }

      if (part.type === "step-start") {
        this.updateSubagentStepStart(part.sessionID, part.snapshot);
      }

      if (part.type === "step-finish") {
        this.updateSubagentStepFinish(part.sessionID, part.tokens, part.cost, part.snapshot);
      }

      // For focused subagents, fall through to process text/reasoning parts
      if (part.type !== "text" && part.type !== "reasoning") {
        this.lastUpdated = Date.now();
        return;
      }

      if (!this.isFocusedSubagentSession(part.sessionID)) {
        this.lastUpdated = Date.now();
        return;
      }
      // Focused subagent text/reasoning: fall through to normal part processing
    }

    const messageID = part.messageID;
    const messageInfo = this.messages.get(messageID);

    if (part.type === "text") {
      this.textTracker.registerKnownTextPart(messageID, part.id);
      this.textTracker.registerTextPart(messageID, part.id);
    }

    if (part.type === "reasoning") {
      this.thinkingTracker.registerThinkingPart(
        messageID,
        part.id,
        this.thinkingTracker.extractReasoningTitle(part as unknown as Record<string, unknown>),
      );
    }

    const deltaFromUpdated = (event.properties as { delta?: unknown }).delta;
    if (
      part.type === "text" &&
      typeof deltaFromUpdated === "string" &&
      deltaFromUpdated.length > 0
    ) {
      this.emitThinkingFinishedOnce(part.sessionID, messageID);
      this.applyTextDelta(part.sessionID, messageID, part.id, deltaFromUpdated, part.text);
      this.lastUpdated = Date.now();
      return;
    }

    if (
      part.type === "reasoning" &&
      typeof deltaFromUpdated === "string" &&
      deltaFromUpdated.length > 0
    ) {
      const partText = "text" in part && typeof part.text === "string" ? part.text : undefined;
      this.applyThinkingDelta(
        part.sessionID,
        messageID,
        part.id,
        deltaFromUpdated,
        partText,
        this.thinkingTracker.extractReasoningTitle(part as unknown as Record<string, unknown>),
      );
      this.lastUpdated = Date.now();
      return;
    }

    if (part.type === "reasoning") {
      // Fire the thinking callback on every reasoning update. The first update
      // preserves the old lightweight indicator behavior for callers that do
      // not display full reasoning content.
      const isFirstUpdate = !this.thinkingTracker.hasThinkingFired(messageID);
      if (isFirstUpdate) {
        this.thinkingTracker.markThinkingFired(messageID);
      }

      const partText = "text" in part && typeof part.text === "string" ? part.text : "";
      const wasUpdated = this.thinkingTracker.setThinkingPartSnapshot(
        messageID,
        part.id,
        partText,
        this.thinkingTracker.extractReasoningTitle(part as unknown as Record<string, unknown>),
      );
      if (isFirstUpdate || wasUpdated) {
        this.emitThinkingUpdate(part.sessionID, messageID, isFirstUpdate);
      }
    } else if (part.type === "text" && "text" in part && part.text) {
      const wasUpdated =
        messageInfo && messageInfo.role === "assistant"
          ? this.textTracker.setTextPartSnapshot(messageID, part.id, part.text)
          : this.textTracker.setOptimisticTextSnapshot(messageID, part.id, part.text);
      if (!wasUpdated) {
        return;
      }

      this.emitThinkingFinishedOnce(part.sessionID, messageID);

      const fullText = this.textTracker.getCombinedMessageText(messageID);

      if (messageInfo && messageInfo.role === "assistant") {
        this.startTypingIndicator();
        this.emitPartialText(part.sessionID, messageID, fullText);
      } else if (messageInfo && messageInfo.role === "user") {
        this.emitExternalUserInputIfReady(part.sessionID, messageID);
      } else {
        const state = this.textTracker.getOrCreateTextMessageState(messageID);
        state.optimisticUpdateCount++;

        if (state.optimisticUpdateCount >= 2) {
          this.emitPartialText(part.sessionID, messageID, fullText);
        }
      }
    } else if (part.type === "tool") {
      const state = part.state;
      const input = "input" in state ? (state.input as { [key: string]: unknown }) : undefined;
      const title = "title" in state ? state.title : undefined;

      if (part.tool === "task") {
        this.updateSubagentFromTaskTool(part.sessionID, input);
      }

      logger.debug(
        `[Aggregator] Tool event: callID=${part.callID}, tool=${part.tool}, status=${"status" in state ? state.status : "unknown"}`,
      );

      this.emit("rootToolUpdate", {
        sessionId: part.sessionID,
        messageId: messageID,
        callId: part.callID,
        tool: part.tool,
        state: part.state,
        input,
        title,
        metadata: "metadata" in state ? (state.metadata as { [key: string]: unknown }) : undefined,
        hasFileAttachment: false,
      });

      if (part.tool === "question") {
        logger.debug(`[Aggregator] Question tool part update:`, JSON.stringify(part, null, 2));

        // If the question tool fails, clear the active poll
        // so the agent can recreate it with corrected data
        if ("status" in state && state.status === "error") {
          logger.info(
            `[Aggregator] Question tool failed with error, clearing active poll. callID=${part.callID}`,
          );
          setImmediate(() => {
            this.emit("questionError");
          });
          return;
        }

        // NOTE: Questions are now handled via "question.asked" event, not via tool part updates.
        // This ensures we have access to the requestID needed for question.reply().
      }

      if ("status" in state && state.status === "completed") {
        logger.debug(
          `[Aggregator] Tool completed: callID=${part.callID}, tool=${part.tool}`,
          JSON.stringify(state, null, 2),
        );

        const completedKey = `completed-${part.callID}`;

        if (!this.processedToolStates.has(completedKey)) {
          this.processedToolStates.add(completedKey);

          const preparedFileContext = this.prepareToolFileContext(
            part.tool,
            input,
            title,
            state.metadata as { [key: string]: unknown } | undefined,
          );

          const toolData: ToolInfo = {
            sessionId: part.sessionID,
            messageId: messageID,
            callId: part.callID,
            tool: part.tool,
            state: part.state,
            input,
            title,
            metadata: state.metadata as { [key: string]: unknown },
            hasFileAttachment: !!preparedFileContext.fileData,
          };

          logger.debug(
            `[Aggregator] Sending tool notification to Telegram: tool=${part.tool}, title=${title || "N/A"}`,
          );

          this.emit("tool", toolData);

          if (preparedFileContext.fileData) {
            logger.debug(
              `[Aggregator] Sending ${part.tool} file: ${preparedFileContext.fileData.filename} (${preparedFileContext.fileData.buffer.length} bytes)`,
            );
            this.emit("toolFile", {
              ...toolData,
              hasFileAttachment: true,
              fileData: preparedFileContext.fileData,
            });
          }

          if (preparedFileContext.fileChange) {
            this.emit("fileChange", preparedFileContext.fileChange);
          }
        }
      }
    }

    this.lastUpdated = Date.now();
  }

  private handleMessagePartDelta(event: MessagePartDeltaEventRaw): void {
    const part = event.properties.part;
    const sessionID = part?.sessionID || event.properties.sessionID;
    const messageID = part?.messageID || event.properties.messageID;
    const partID = part?.id || event.properties.partID || "text";
    const partType = part?.type || event.properties.type;
    const delta = event.properties.delta;

    if (!sessionID || !messageID || typeof delta !== "string" || delta.length === 0) {
      return;
    }

    if (
      partType === "reasoning" ||
      (!partType && this.thinkingTracker.isKnownThinkingPart(messageID, partID))
    ) {
      const title = part
        ? this.thinkingTracker.extractReasoningTitle(part as unknown as Record<string, unknown>)
        : undefined;
      this.applyThinkingDelta(sessionID, messageID, partID, delta, part?.text, title);
      return;
    }

    if (partType && partType !== "text") {
      return;
    }

    if (partType === "text") {
      this.textTracker.registerKnownTextPart(messageID, partID);
      this.textTracker.registerTextPart(messageID, partID);
    } else {
      const isKnownTextPart = this.textTracker.hasKnownTextPart(messageID, partID);
      const thinkingFired = this.thinkingTracker.hasThinkingFired(messageID);

      if (thinkingFired && !isKnownTextPart) {
        return;
      }

      if (!thinkingFired && !isKnownTextPart) {
        this.textTracker.registerKnownTextPart(messageID, partID);
        this.textTracker.registerTextPart(messageID, partID);
      }
    }

    this.emitThinkingFinishedOnce(sessionID, messageID);
    this.applyTextDelta(sessionID, messageID, partID, delta, part?.text);
  }

  private applyTextDelta(
    sessionID: string,
    messageID: string,
    partID: string,
    delta: string,
    fullTextHint?: string,
  ): void {
    if (sessionID !== this.currentSessionId && !this.isFocusedSubagentSession(sessionID)) {
      return;
    }

    this.textTracker.registerTextPart(messageID, partID);

    const state = this.textTracker.getOrCreateTextMessageState(messageID);
    const previous = state.partTexts.get(partID) || "";
    let accumulated = `${previous}${delta}`;

    if (typeof fullTextHint === "string" && fullTextHint.length > accumulated.length) {
      accumulated = fullTextHint;
    }

    state.partTexts.set(partID, accumulated);

    const combined = this.textTracker.getCombinedMessageText(messageID);
    if (!combined.trim()) {
      return;
    }

    const messageInfo = this.messages.get(messageID);
    if (messageInfo?.role === "user") {
      this.emitExternalUserInputIfReady(sessionID, messageID);
      return;
    }

    this.startTypingIndicator();
    this.emitPartialText(sessionID, messageID, combined);
  }

  private getOrCreateTextMessageState(messageID: string): TextMessageState {
    // Note: We still use this internally but delegate to textTracker for data
    return this.textTracker.getOrCreateTextMessageState(messageID);
  }

  private applyThinkingDelta(
    sessionID: string,
    messageID: string,
    partID: string,
    delta: string,
    fullTextHint?: string,
    title?: string,
  ): void {
    if (sessionID !== this.currentSessionId && !this.isFocusedSubagentSession(sessionID)) {
      return;
    }

    this.thinkingTracker.registerThinkingPart(messageID, partID, title);

    const state = this.thinkingTracker.getOrCreateThinkingMessageState(messageID);
    const existing = state.sections.get(partID);
    const previous = existing?.text ?? "";
    let accumulated = `${previous}${delta}`;

    if (typeof fullTextHint === "string" && fullTextHint.length > accumulated.length) {
      accumulated = fullTextHint;
    }

    this.thinkingTracker.setThinkingPartSnapshot(messageID, partID, accumulated, title ?? existing?.title);
    this.emitThinkingUpdate(sessionID, messageID, false);
  }

  private emitThinkingUpdate(
    sessionId: string,
    messageId: string,
    isFirstUpdate: boolean,
  ): void {
    const sections = this.thinkingTracker.getThinkingSections(messageId);
    if (sections.length === 0) {
      return;
    }

    setImmediate(() => {
      this.emit("thinking", { sessionId, messageId, sections, isFirstUpdate });
    });
  }

  private emitThinkingFinishedOnce(sessionId: string, messageId: string): void {
    if (
      !this.thinkingTracker.hasThinkingFired(messageId) ||
      this.thinkingTracker.hasThinkingFinished(messageId)
    ) {
      return;
    }

    this.thinkingTracker.markThinkingFinished(messageId);
    setImmediate(() => {
      this.emit("thinkingFinished", sessionId, messageId);
    });
  }

  private emitExternalUserInputIfReady(sessionId: string, messageId: string): void {
    if (sessionId !== this.currentSessionId || this.deliveredExternalUserMessageIds.has(messageId)) {
      return;
    }

    const messageInfo = this.messages.get(messageId);
    if (!messageInfo || messageInfo.role !== "user") {
      return;
    }

    const messageText = this.textTracker.getCombinedMessageText(messageId).trim();
    if (!messageText) {
      return;
    }

    this.deliveredExternalUserMessageIds.add(messageId);
    this.cleanupCompletedMessage(messageId);

    setImmediate(() => {
      Promise.resolve(
        (() => {
          this.emit("externalUserInput", sessionId, messageId, messageText);
        })(),
      ).catch((err) => {
        logger.error("[Aggregator] Error in external user input callback:", err);
      });
    });
  }

  private cleanupCompletedMessage(messageId: string): void {
    this.textTracker.cleanupCompletedMessage(messageId);
    this.thinkingTracker.cleanupCompletedMessage(messageId);
    this.messages.delete(messageId);

    if (!this.textTracker.hasActiveMessage()) {
      logger.debug("[Aggregator] No more active messages, stopping typing indicator");
      this.stopTypingIndicator();
    }
  }

  private emitPartialText(sessionId: string, messageId: string, messageText: string): void {
    if (!messageText.trim()) {
      return;
    }

    try {
      this.emit("partial", sessionId, messageId, messageText);
    } catch (err) {
      logger.error("[Aggregator] Error in partial callback:", err);
    }
  }

  private prepareToolFileContext(
    tool: string,
    input: { [key: string]: unknown } | undefined,
    title: string | undefined,
    metadata: { [key: string]: unknown } | undefined,
  ): PreparedToolFileContext {
    if (tool === "write" && input) {
      const filePath =
        typeof input.filePath === "string" ? normalizePathForDisplay(input.filePath) : "";
      const hasContent = typeof input.content === "string";
      const content = hasContent ? (input.content as string) : "";

      if (!filePath || !hasContent) {
        return { fileData: null, fileChange: null };
      }

      return {
        fileData: prepareCodeFile(content, filePath, "write"),
        fileChange: {
          file: filePath,
          additions: content.split("\n").length,
          deletions: 0,
        },
      };
    }

    if (tool === "edit" && metadata) {
      const editMetadata = metadata as {
        diff?: unknown;
        filediff?: { file?: string; additions?: number; deletions?: number };
      };
      const filePath = editMetadata.filediff?.file
        ? normalizePathForDisplay(editMetadata.filediff.file)
        : "";
      const diffText = typeof editMetadata.diff === "string" ? editMetadata.diff : "";

      if (!filePath || !diffText) {
        return { fileData: null, fileChange: null };
      }

      return {
        fileData: prepareCodeFile(diffText, filePath, "edit"),
        fileChange: {
          file: filePath,
          additions: editMetadata.filediff?.additions || 0,
          deletions: editMetadata.filediff?.deletions || 0,
        },
      };
    }

    if (tool === "apply_patch") {
      const patchMetadata = metadata as
        | {
            filediff?: { file?: string; additions?: number; deletions?: number };
            diff?: string;
          }
        | undefined;

      const filePathFromInput =
        input && typeof input.filePath === "string"
          ? normalizePathForDisplay(input.filePath)
          : input && typeof input.path === "string"
            ? normalizePathForDisplay(input.path)
            : "";
      const filePathFromTitle = title ? extractFirstUpdatedFileFromTitle(title) : "";

      const filePath =
        (patchMetadata?.filediff?.file && normalizePathForDisplay(patchMetadata.filediff.file)) ||
        filePathFromInput ||
        normalizePathForDisplay(filePathFromTitle);
      const diffText =
        typeof patchMetadata?.diff === "string"
          ? patchMetadata.diff
          : input && typeof input.patchText === "string"
            ? input.patchText
            : "";

      if (!filePath) {
        return { fileData: null, fileChange: null };
      }

      const fileChange = patchMetadata?.filediff
        ? {
            file: filePath,
            additions: patchMetadata.filediff.additions || 0,
            deletions: patchMetadata.filediff.deletions || 0,
          }
        : diffText
          ? (() => {
              const changes = countDiffChangesFromText(diffText);
              return {
                file: filePath,
                additions: changes.additions,
                deletions: changes.deletions,
              };
            })()
          : null;

      return {
        fileData: diffText ? prepareCodeFile(diffText, filePath, "edit") : null,
        fileChange,
      };
    }

    return { fileData: null, fileChange: null };
  }

  private handleSessionStatus(
    event: Event & {
      type: "session.status";
    },
  ): void {
    const { sessionID, status } = event.properties as {
      sessionID: string;
      status?: {
        type?: string;
        attempt?: number;
        message?: string;
        next?: number;
      };
    };

    if (sessionID !== this.currentSessionId) {
      return;
    }

    if (status?.type !== "retry") {
      return;
    }

    const message = status.message?.trim() || "Unknown retry error";

    logger.warn(
      `[Aggregator] Session retry: session=${sessionID}, attempt=${status.attempt ?? "n/a"}, message=${message}`,
    );

    setImmediate(() => {
      this.emit("sessionRetry", {
        sessionId: sessionID,
        attempt: status.attempt,
        message,
        next: status.next,
      });
    });
  }

  private handleSessionIdle(
    event: Event & {
      type: "session.idle";
    },
  ): void {
    const { sessionID } = event.properties;

    if (this.isTrackedChildSession(sessionID)) {
      logger.info(`[Aggregator] Subagent session became idle: ${sessionID}`);
      this.setSubagentTerminalStatus(sessionID, "completed");
      return;
    }

    if (sessionID !== this.currentSessionId) {
      return;
    }

    logger.info(`[Aggregator] Session became idle: ${sessionID}`);

    // Stop typing indicator when session goes idle
    this.stopTypingIndicator();

    setImmediate(() => {
      this.emit("sessionIdle", sessionID);
    });
  }

  private handleSessionCompacted(
    event: Event & {
      type: "session.compacted";
    },
  ): void {
    const properties = event.properties as { sessionID: string };
    const { sessionID } = properties;

    if (sessionID !== this.currentSessionId) {
      return;
    }

    logger.info(`[Aggregator] Session compacted: ${sessionID}`);

    // Reload context from history after compaction
    setImmediate(() => {
      const project = getCurrentProject();
      if (project) {
        this.emit("sessionCompacted", sessionID, project.worktree);
      }
    });
  }

  private handleSessionError(
    event: Event & {
      type: "session.error";
    },
  ): void {
    const { sessionID, error } = event.properties as {
      sessionID: string;
      error?: {
        name?: string;
        message?: string;
        data?: { message?: string };
      };
    };

    const message =
      error?.data?.message || error?.message || error?.name || "Unknown session error";

    if (sessionID && this.isTrackedChildSession(sessionID)) {
      logger.warn(`[Aggregator] Subagent session error: ${sessionID}: ${message}`);
      this.setSubagentTerminalStatus(sessionID, "error", message);
      return;
    }

    if (sessionID !== this.currentSessionId) {
      return;
    }

    logger.warn(`[Aggregator] Session error: ${sessionID}: ${message}`);
    this.stopTypingIndicator();

    // Mark all running/pending subagents as errored
    for (const subagent of this.subagentStates.values()) {
      if (subagent.parentSessionId !== sessionID) continue;
      if (subagent.status === "running" || subagent.status === "pending") {
        subagent.status = "error";
        subagent.currentTool = undefined;
        subagent.currentToolInput = undefined;
        subagent.currentToolTitle = undefined;
        subagent.terminalMessage = message;
        subagent.updatedAt = Date.now();
      }
    }
    this.emitSubagentState();

    setImmediate(() => {
      this.emit("sessionError", sessionID, message);
    });
  }

  private handleQuestionAsked(
    event: Event & {
      type: "question.asked";
    },
  ): void {
    const { id, sessionID, questions } = event.properties;

    if (sessionID !== this.currentSessionId) {
      logger.debug(
        `[Aggregator] Ignoring question.asked for different session: ${sessionID} (current: ${this.currentSessionId})`,
      );
      return;
    }

    logger.info(`[Aggregator] Question asked: requestID=${id}, questions=${questions.length}`);

    setImmediate(async () => {
      try {
        await (async () => {
          this.emit("question", questions as Question[], id, sessionID);
        })();
      } catch (err) {
        logger.error("[Aggregator] Error in question callback:", err);
      }
    });
  }

  private handleSessionDiff(event: Event): void {
    const properties = event.properties as {
      sessionID: string;
      diff: Array<{ file: string; additions: number; deletions: number }>;
    };

    if (properties.sessionID !== this.currentSessionId) {
      return;
    }

    logger.debug(`[Aggregator] Session diff: ${properties.diff.length} files changed`);

    const diffs: FileChange[] = properties.diff.map((d) => ({
      file: d.file,
      additions: d.additions,
      deletions: d.deletions,
    }));

    setImmediate(() => {
      this.emit("sessionDiff", properties.sessionID, diffs);
    });
  }

  private handlePermissionAsked(
    event: Event & {
      type: "permission.asked";
    },
  ): void {
    const request = event.properties;

    const isCurrent = request.sessionID === this.currentSessionId;
    const isTrackedChild = this.isTrackedChildSession(request.sessionID);

    if (!isCurrent && !isTrackedChild) {
      logger.debug(
        `[Aggregator] Ignoring permission.asked for different session: ${request.sessionID} (current: ${this.currentSessionId})`,
      );
      return;
    }

    logger.info(
      `[Aggregator] Permission asked: requestID=${request.id}, type=${request.permission}, patterns=${request.patterns.length}, subagent=${isTrackedChild}`,
    );

    setImmediate(async () => {
      try {
        await (async () => {
          this.emit("permission", request as PermissionRequest);
        })();
      } catch (err) {
        logger.error("[Aggregator] Error in permission callback:", err);
      }
    });
  }
}

export const summaryAggregator = new SummaryAggregator();
