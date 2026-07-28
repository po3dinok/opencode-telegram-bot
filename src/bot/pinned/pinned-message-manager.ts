import type { Api } from "grammy";
import { InlineKeyboard } from "grammy";
import { logger } from "../../utils/logger.js";
import { opencodeClient } from "../../opencode/client.js";
import { getGitWorktreeContext } from "../../app/services/worktree-service.js";
import { getCurrentSession } from "../../app/services/session-service.js";
import {
  getCurrentProject,
  getPinnedMessageId,
  setPinnedMessageId,
  clearPinnedMessageId,
} from "../../app/stores/settings-store.js";
import {
  DEFAULT_CONTEXT_LIMIT,
  getModelContextLimit,
} from "../../app/services/model-context-limit-service.js";
import { getStoredModel } from "../../app/services/model-selection-service.js";
import { isExpectedOpencodeUnavailableError } from "../../utils/opencode-error.js";
import {
  isTelegramRateLimited,
  setTelegramRateLimitCooldown,
  getTelegramRetryAfterMs,
  getTelegramRateLimitCooldownMs,
} from "../../utils/telegram-rate-limit-retry.js";
import type { SubagentInfo } from "../../app/managers/summary-aggregator-types.js";
import type {
  FileChange,
  PinnedMessageState,
  SubagentDisplayInfo,
  TokensInfo,
} from "./pinned-message-types.js";
import { SUBAGENT_LOGS_CALLBACK } from "../callbacks/subagent-logs-callback-handler.js";
import { t } from "../../i18n/index.js";
import {
  formatContextLine,
  formatCostLine,
  formatModelDisplayName,
} from "./pinned-message-format.js";

class PinnedMessageManager {
  private static readonly MIN_UPDATE_INTERVAL_MS = 3_000;

  private api: Api | null = null;
  private chatId: number | null = null;
  private state: PinnedMessageState = {
    messageId: null,
    chatId: null,
    sessionId: null,
    sessionTitle: t("pinned.default_session_title"),
    attachActive: false,
    attachBusy: false,
    projectPath: "",
    projectBranch: null,
    projectWorktreePath: null,
    tokensUsed: 0,
    tokensLimit: 0,
    lastUpdated: 0,
    changedFiles: [],
    cost: 0,
    subagents: [],
  };
  private contextLimit: number | null = null;
  private onKeyboardUpdateCallback?: (tokensUsed: number, tokensLimit: number) => void;
  private updateDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private updateTask: Promise<void> | null = null;
  private pendingUpdate = false;
  private pendingForceUpdate = false;
  private lastRenderedMessageText: string | null = null;
  private lastSuccessfulUpdateTime = 0;

  /**
   * Initialize manager with bot API and chat ID
   */
  initialize(api: Api, chatId: number): void {
    this.api = api;
    this.chatId = chatId;

    // Restore pinned message ID from settings
    const savedMessageId = getPinnedMessageId();
    if (savedMessageId) {
      this.state.messageId = savedMessageId;
      this.state.chatId = chatId;
    }
  }

  /**
   * Update subagent info for the pinned message.
   * Converts from full SubagentInfo to display-oriented SubagentDisplayInfo.
   */
  updateSubagentStats(subagents: SubagentInfo[]): void {
    const display: SubagentDisplayInfo[] = subagents.map((s) => ({
      cardId: s.cardId,
      description: s.description || s.prompt || s.command || "",
      status: s.status,
      currentTool: s.currentTool,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      terminalMessage: s.terminalMessage,
    }));

    // Snapshot comparison to avoid unnecessary re-renders
    const snapshot = display
      .map((d) => `${d.cardId}|${d.status}|${d.currentTool ?? ""}|${d.updatedAt}`)
      .join(",");
    const lastSnapshot = JSON.stringify(this.state.subagents);
    if (snapshot === lastSnapshot) {
      return;
    }

    this.state.subagents = display;

    // Track when the last running subagent resolved
    const hasRunning = display.some((d) => d.status === "running" || d.status === "pending");
    if (!hasRunning) {
      this.state.subagentResolvedAt = Date.now();
    } else {
      this.state.subagentResolvedAt = undefined;
    }

    // Start/stop the duration refresh timer
    this.toggleSubagentTimer(display);

    // Debounce via scheduleDebouncedUpdate() instead of calling updatePinnedMessage()
    // directly — coalesces rapid subagent events to avoid hitting Telegram edit rate limits.
    this.scheduleDebouncedUpdate();
  }

  /** Format a duration in ms to a short human-readable string like "6.5 мин". */
  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) return `${seconds}с`;
    const minutes = seconds / 60;
    return `${minutes.toFixed(1)} мин`;
  }

  /**
   * Shorten a cardId to the last 10 chars for compact display.
   * e.g. "bg_e9de1278e3f2a1b4" → "e3f2a1b4"
   */
  private shortenCardId(cardId: string): string {
    if (cardId.length <= 10) return cardId;
    return cardId.slice(-10);
  }

  private subagentRefreshTimer: ReturnType<typeof setInterval> | null = null;

  private toggleSubagentTimer(subagents: SubagentDisplayInfo[]): void {
    const hasActive = subagents.some((s) => s.status === "running" || s.status === "pending");
    if (hasActive && !this.subagentRefreshTimer) {
      // Refresh durations every 30s while subagents are running
      this.subagentRefreshTimer = setInterval(() => {
        void this.updatePinnedMessage();
      }, 30_000);
    } else if (!hasActive && this.subagentRefreshTimer) {
      clearInterval(this.subagentRefreshTimer);
      this.subagentRefreshTimer = null;
    }
  }

  private stopSubagentTimer(): void {
    if (this.subagentRefreshTimer) {
      clearInterval(this.subagentRefreshTimer);
      this.subagentRefreshTimer = null;
    }
  }

  /**
   * Called when session changes - create new pinned message
   */
  async onSessionChange(sessionId: string, sessionTitle: string): Promise<void> {
    logger.info(`[PinnedManager] Session changed: ${sessionId}, title: ${sessionTitle}`);

    // Reset tokens for new session
    this.state.tokensUsed = 0;
    this.state.cost = 0;
    this.state.subagents = [];
    this.state.subagentResolvedAt = undefined;
    this.stopSubagentTimer();

    // Update state
    this.state.sessionId = sessionId;
    this.state.sessionTitle = sessionTitle || t("pinned.default_session_title");
    this.state.attachActive = false;
    this.state.attachBusy = false;

    await this.refreshProjectMetadata();

    // Fetch context limit for current model
    await this.fetchContextLimit();

    // Trigger keyboard update callback with reset context (0 tokens)
    if (this.onKeyboardUpdateCallback && this.state.tokensLimit > 0) {
      this.onKeyboardUpdateCallback(this.state.tokensUsed, this.state.tokensLimit);
    }

    // Reset changed files for new session
    this.state.changedFiles = [];
    this.lastRenderedMessageText = null;
    this.pendingUpdate = false;
    this.pendingForceUpdate = false;

    // Unpin old message and create new one
    await this.unpinOldMessage();
    await this.createPinnedMessage();

    // Load existing diffs from API (for session restoration)
    await this.loadDiffsFromApi(sessionId);
  }

  /**
   * Restore in-memory state for a persisted pinned message without creating a new Telegram message.
   */
  async restoreExistingSession(sessionId: string, sessionTitle: string): Promise<void> {
    logger.info(`[PinnedManager] Restoring existing pinned message for session: ${sessionId}`);

    this.state.sessionId = sessionId;
    this.state.sessionTitle = sessionTitle || t("pinned.default_session_title");
    this.state.attachActive = false;
    this.state.attachBusy = false;
    this.state.changedFiles = [];
    this.state.subagents = [];
    this.state.subagentResolvedAt = undefined;
    this.lastRenderedMessageText = null;
    this.pendingUpdate = false;
    this.pendingForceUpdate = false;
    this.stopSubagentTimer();

    await this.refreshProjectMetadata();
    await this.fetchContextLimit();

    if (this.onKeyboardUpdateCallback && this.state.tokensLimit > 0) {
      this.onKeyboardUpdateCallback(this.state.tokensUsed, this.state.tokensLimit);
    }

    await this.updatePinnedMessage(true);
    await this.loadDiffsFromApi(sessionId);
  }

  /**
   * Called when session title is updated (after first message)
   */
  async onSessionTitleUpdate(newTitle: string): Promise<void> {
    if (this.state.sessionTitle !== newTitle && newTitle) {
      logger.debug(`[PinnedManager] Session title updated: ${newTitle}`);
      this.state.sessionTitle = newTitle;
      await this.updatePinnedMessage();
    }
  }

  async setAttachState(active: boolean, busy: boolean): Promise<void> {
    const nextBusy = active ? busy : false;
    if (this.state.attachActive === active && this.state.attachBusy === nextBusy) {
      return;
    }

    this.state.attachActive = active;
    this.state.attachBusy = nextBusy;
    await this.updatePinnedMessage();
  }

  /**
   * Load context token usage from session history
   */
  async loadContextFromHistory(sessionId: string, directory: string): Promise<void> {
    try {
      logger.debug(`[PinnedManager] Loading context from history for session: ${sessionId}`);

      const { data: messagesData, error } = await opencodeClient.session.messages({
        sessionID: sessionId,
        directory,
      });

      if (error || !messagesData) {
        if (isExpectedOpencodeUnavailableError(error)) {
          logger.warn("[PinnedManager] OpenCode server unavailable; skipping session history load");
        } else {
          logger.warn("[PinnedManager] Failed to load session history:", error);
        }
        return;
      }

      // Get the maximum context size and total cost from session history
      // Context = input + cache.read (cache.read contains previously cached context)
      let maxContextSize = 0;
      let totalCost = 0;
      logger.debug(`[PinnedManager] Processing ${messagesData.length} messages from history`);

      messagesData.forEach(({ info }) => {
        if (info.role === "assistant") {
          const assistantInfo = info as {
            summary?: boolean;
            tokens?: {
              input: number;
              cache?: { read: number };
            };
            cost?: number;
          };

          // Skip summary messages (technical, not real agent responses)
          if (assistantInfo.summary) {
            logger.debug(`[PinnedManager] Skipping summary message`);
            return;
          }

          const input = assistantInfo.tokens?.input || 0;
          const cacheRead = assistantInfo.tokens?.cache?.read || 0;
          const contextSize = input + cacheRead;
          const cost = assistantInfo.cost || 0;

          logger.debug(
            `[PinnedManager] Assistant message: input=${input}, cache.read=${cacheRead}, total=${contextSize}, cost=$${cost.toFixed(2)}`,
          );

          // Keep track of maximum context size (peak usage in session)
          if (contextSize > maxContextSize) {
            maxContextSize = contextSize;
          }

          // Accumulate total session cost
          totalCost += cost;
        }
      });

      this.state.tokensUsed = maxContextSize;
      this.state.cost = totalCost;
      this.state.sessionId = sessionId;

      logger.info(
        `[PinnedManager] Loaded context from history: ${this.state.tokensUsed} tokens, cost: $${this.state.cost.toFixed(2)}`,
      );

      await this.updatePinnedMessage();
    } catch (err) {
      if (isExpectedOpencodeUnavailableError(err)) {
        logger.warn("[PinnedManager] OpenCode server unavailable; skipping session history load");
      } else {
        logger.error("[PinnedManager] Error loading context from history:", err);
      }
    }
  }

  /**
   * Called when session is compacted - reload context from history
   */
  async onSessionCompacted(sessionId: string, directory: string): Promise<void> {
    logger.info(`[PinnedManager] Session compacted, reloading context: ${sessionId}`);

    // Reload context from updated history (after compaction)
    await this.loadContextFromHistory(sessionId, directory);
  }

  /**
   * Called when assistant message completes with token info
   */
  async onMessageComplete(tokens: TokensInfo): Promise<void> {
    // Ensure context limit is available even if session was restored
    // without a fresh onSessionChange call (for example after /abort + continue).
    if (this.getContextLimit() === 0) {
      await this.fetchContextLimit();
    }

    // Context = input + cache.read (cache.read contains previously cached context)
    // This represents the actual context window usage
    this.state.tokensUsed = tokens.input + tokens.cacheRead;

    logger.debug(
      `[PinnedManager] Tokens updated: ${this.state.tokensUsed}/${this.state.tokensLimit}`,
    );

    // Also fetch latest session title (it may have changed after first message)
    await this.refreshSessionTitle();

    await this.updatePinnedMessage();
  }

  /**
   * Update tokens in memory without triggering an API call.
   * Used for intermediate (non-completed) message.updated events
   * to keep pinned state in sync with keyboardManager.
   */
  updateTokensSilent(tokens: TokensInfo): void {
    this.state.tokensUsed = tokens.input + tokens.cacheRead;
    logger.debug(
      `[PinnedManager] Tokens updated (silent): ${this.state.tokensUsed}/${this.state.tokensLimit}`,
    );
  }

  /**
   * Refresh the pinned message with current in-memory state.
   * Used at thinking time to push accumulated silent updates to Telegram.
   */
  async refresh(): Promise<void> {
    await this.refreshProjectMetadata();
    await this.updatePinnedMessage(true);
  }

  /**
   * Called when cost info is received from SSE events
   */
  async onCostUpdate(cost: number): Promise<void> {
    if (!Number.isFinite(cost) || cost === 0) {
      logger.debug("[PinnedManager] Ignoring non-impacting cost update");
      return;
    }

    const currentCost = this.state.cost || 0;
    this.state.cost = currentCost + cost;
    logger.debug(
      `[PinnedManager] Cost added: $${cost.toFixed(2)}, total session: $${(this.state.cost || 0).toFixed(2)}`,
    );
    await this.updatePinnedMessage();
  }

  /**
   * Set callback for keyboard updates when context changes
   */
  setOnKeyboardUpdate(callback: (tokensUsed: number, tokensLimit: number) => void): void {
    this.onKeyboardUpdateCallback = callback;
    logger.debug("[PinnedManager] Keyboard update callback registered");

    // Fire immediately with current state to fix race condition:
    // onSessionChange may have already run before this callback was registered.
    const limit = this.state.tokensLimit > 0 ? this.state.tokensLimit : this.contextLimit || 0;
    if (limit > 0) {
      callback(this.state.tokensUsed, limit);
    }
  }

  /**
   * Get current context information
   */
  getContextInfo(): { tokensUsed: number; tokensLimit: number } | null {
    // Use cached contextLimit if tokensLimit is not set yet
    const limit = this.state.tokensLimit > 0 ? this.state.tokensLimit : this.contextLimit || 0;
    if (limit === 0) {
      return null;
    }
    return {
      tokensUsed: this.state.tokensUsed,
      tokensLimit: limit,
    };
  }

  /**
   * Get context limit (for keyboard display when no session)
   * Returns cached limit or 0 if not available
   */
  getContextLimit(): number {
    return this.contextLimit || this.state.tokensLimit || 0;
  }

  /**
   * Refresh context limit for current model (call after model change)
   */
  async refreshContextLimit(): Promise<void> {
    await this.fetchContextLimit();
  }

  /**
   * Called when session.diff SSE event is received.
   * Only overwrites if non-empty (API may return empty while tool events collected data).
   */
  async onSessionDiff(diffs: FileChange[]): Promise<void> {
    if (diffs.length === 0 && this.state.changedFiles.length > 0) {
      logger.debug("[PinnedManager] Ignoring empty session.diff, keeping tool-collected data");
      return;
    }

    if (this.areFileDiffsEqual(this.state.changedFiles, diffs)) {
      logger.debug("[PinnedManager] Ignoring unchanged session.diff");
      return;
    }

    this.state.changedFiles = diffs;
    logger.debug(`[PinnedManager] Session diff updated: ${diffs.length} files`);
    await this.updatePinnedMessage();
  }

  /**
   * Called when a single file is changed (from tool events: edit/write)
   */
  addFileChange(change: FileChange): void {
    const existing = this.state.changedFiles.find((f) => f.file === change.file);
    if (existing) {
      existing.additions += change.additions;
      existing.deletions += change.deletions;
    } else {
      this.state.changedFiles.push(change);
    }
    logger.debug(
      `[PinnedManager] File change added: ${change.file} (+${change.additions} -${change.deletions}), total: ${this.state.changedFiles.length}`,
    );

    // Schedule debounced update (avoid spamming Telegram API on rapid tool events)
    this.scheduleDebouncedUpdate();
  }

  private scheduleDebouncedUpdate(): void {
    if (this.updateDebounceTimer) {
      clearTimeout(this.updateDebounceTimer);
    }
    this.updateDebounceTimer = setTimeout(() => {
      this.updateDebounceTimer = null;
      void this.updatePinnedMessage();
    }, 1000);
  }

  /**
   * Load file diffs from API for current session.
   * Tries session.diff() first, falls back to parsing session.messages() tool parts.
   */
  private async loadDiffsFromApi(sessionId: string): Promise<void> {
    try {
      const project = getCurrentProject();
      if (!project) {
        logger.debug("[PinnedManager] loadDiffsFromApi: no project");
        return;
      }

      logger.debug(`[PinnedManager] loadDiffsFromApi: trying session.diff() for ${sessionId}`);

      // Try session.diff() API first
      const { data, error } = await opencodeClient.session.diff({
        sessionID: sessionId,
        directory: project.worktree,
      });

      logger.debug(
        `[PinnedManager] session.diff() result: error=${!!error}, data.length=${data?.length ?? 0}`,
      );

      if (!error && data && data.length > 0) {
        this.state.changedFiles = data.map((d) => ({
          file: d.file,
          additions: d.additions,
          deletions: d.deletions,
        }));
        logger.info(
          `[PinnedManager] Loaded ${this.state.changedFiles.length} file diffs from session.diff()`,
        );
        await this.updatePinnedMessage();
        return;
      }

      // Fallback: parse tool parts from session messages
      logger.debug("[PinnedManager] session.diff() empty, trying loadDiffsFromMessages()");
      await this.loadDiffsFromMessages(sessionId, project.worktree);
    } catch (err) {
      if (isExpectedOpencodeUnavailableError(err)) {
        logger.debug("[PinnedManager] OpenCode server unavailable; skipping diff restore");
      } else {
        logger.debug("[PinnedManager] Could not load diffs from API:", err);
      }
    }
  }

  /**
   * Fallback: extract file changes from session message tool parts
   */
  private async loadDiffsFromMessages(sessionId: string, directory: string): Promise<void> {
    try {
      logger.debug(`[PinnedManager] loadDiffsFromMessages: fetching messages for ${sessionId}`);

      const { data: messagesData, error } = await opencodeClient.session.messages({
        sessionID: sessionId,
        directory,
      });

      if (error || !messagesData) {
        if (isExpectedOpencodeUnavailableError(error)) {
          logger.debug("[PinnedManager] OpenCode server unavailable; skipping diff message restore");
        } else {
          logger.debug(`[PinnedManager] loadDiffsFromMessages: error or no data`);
        }
        return;
      }

      logger.debug(`[PinnedManager] loadDiffsFromMessages: ${messagesData.length} messages`);

      const filesMap = new Map<string, FileChange>();

      let toolCount = 0;
      let fileToolCount = 0;

      for (const { parts } of messagesData) {
        for (const part of parts) {
          if (part.type !== "tool") continue;
          toolCount++;

          const toolPart = part as {
            tool: string;
            state: {
              status: string;
              input?: { [key: string]: unknown };
              metadata?: { [key: string]: unknown };
            };
          };

          if (toolPart.state.status !== "completed") continue;

          if (
            toolPart.tool === "edit" ||
            toolPart.tool === "write" ||
            toolPart.tool === "apply_patch"
          ) {
            fileToolCount++;
          }

          if (
            (toolPart.tool === "edit" || toolPart.tool === "apply_patch") &&
            toolPart.state.metadata &&
            "filediff" in toolPart.state.metadata
          ) {
            const filediff = toolPart.state.metadata.filediff as {
              file?: string;
              additions?: number;
              deletions?: number;
            };
            if (filediff.file) {
              const existing = filesMap.get(filediff.file);
              if (existing) {
                existing.additions += filediff.additions || 0;
                existing.deletions += filediff.deletions || 0;
              } else {
                filesMap.set(filediff.file, {
                  file: filediff.file,
                  additions: filediff.additions || 0,
                  deletions: filediff.deletions || 0,
                });
              }
            }
          } else if (
            toolPart.tool === "write" &&
            toolPart.state.input &&
            "filePath" in toolPart.state.input &&
            "content" in toolPart.state.input
          ) {
            const filePath = toolPart.state.input.filePath as string;
            const content = toolPart.state.input.content as string;
            const lines = content.split("\n").length;
            const existing = filesMap.get(filePath);
            if (existing) {
              existing.additions += lines;
            } else {
              filesMap.set(filePath, {
                file: filePath,
                additions: lines,
                deletions: 0,
              });
            }
          }
        }
      }

      logger.debug(
        `[PinnedManager] loadDiffsFromMessages: found ${toolCount} tool parts, ${fileToolCount} file tools`,
      );

      if (filesMap.size > 0) {
        this.state.changedFiles = Array.from(filesMap.values());
        logger.info(
          `[PinnedManager] Loaded ${this.state.changedFiles.length} file diffs from messages`,
        );
        await this.updatePinnedMessage();
      } else {
        logger.debug("[PinnedManager] loadDiffsFromMessages: no file changes found");
      }
    } catch (err) {
      if (isExpectedOpencodeUnavailableError(err)) {
        logger.debug("[PinnedManager] OpenCode server unavailable; skipping diff message restore");
      } else {
        logger.debug("[PinnedManager] Could not load diffs from messages:", err);
      }
    }
  }

  /**
   * Refresh session title from API
   */
  private async refreshSessionTitle(): Promise<void> {
    const session = getCurrentSession();
    const project = getCurrentProject();

    if (!session || !project) {
      return;
    }

    try {
      const { data: sessionData } = await opencodeClient.session.get({
        sessionID: session.id,
        directory: project.worktree,
      });

      if (sessionData && sessionData.title !== this.state.sessionTitle) {
        this.state.sessionTitle = sessionData.title;
        logger.debug(`[PinnedManager] Session title refreshed: ${sessionData.title}`);
      }
    } catch (err) {
      if (isExpectedOpencodeUnavailableError(err)) {
        logger.debug("[PinnedManager] OpenCode server unavailable; skipping session title refresh");
      } else {
        logger.debug("[PinnedManager] Could not refresh session title:", err);
      }
    }
  }

  /**
   * Refresh current project name and git branch.
   */
  private async refreshProjectMetadata(): Promise<void> {
    const project = getCurrentProject();
    this.state.projectPath = project?.worktree || t("pinned.unknown");
    this.state.projectBranch = null;
    this.state.projectWorktreePath = null;

    if (!project?.worktree) {
      return;
    }

    try {
      const worktreeContext = await getGitWorktreeContext(project.worktree);
      if (!worktreeContext) {
        return;
      }

      this.state.projectPath = worktreeContext.mainProjectPath;
      this.state.projectBranch = worktreeContext.branch;
      this.state.projectWorktreePath = worktreeContext.isLinkedWorktree
        ? worktreeContext.activeWorktreePath
        : null;
    } catch (err) {
      logger.debug("[PinnedManager] Could not resolve git worktree metadata:", err);
    }
  }

  /**
   * Make file path relative to project worktree
   */
  private makeRelativePath(filePath: string): string {
    const normalized = filePath.replace(/\\/g, "/");
    const project = getCurrentProject();

    if (project?.worktree) {
      const worktree = project.worktree.replace(/\\/g, "/");
      if (normalized.startsWith(worktree)) {
        // Remove worktree prefix and leading slash
        let relative = normalized.slice(worktree.length);
        if (relative.startsWith("/")) {
          relative = relative.slice(1);
        }
        return relative || normalized;
      }
    }

    // Fallback: just show last 3 segments if path is still absolute
    const segments = normalized.split("/");
    if (segments.length <= 3) return normalized;
    return ".../" + segments.slice(-3).join("/");
  }

  private areFileDiffsEqual(current: FileChange[], next: FileChange[]): boolean {
    if (current.length !== next.length) {
      return false;
    }

    for (let index = 0; index < current.length; index++) {
      const left = current[index];
      const right = next[index];
      if (
        left.file !== right.file ||
        left.additions !== right.additions ||
        left.deletions !== right.deletions
      ) {
        return false;
      }
    }

    return true;
  }

  /**
   * Fetch context limit from current model configuration
   */
  private async fetchContextLimit(): Promise<void> {
    try {
      const model = getStoredModel();
      this.contextLimit = await getModelContextLimit(model.providerID, model.modelID);
      this.state.tokensLimit = this.contextLimit;
      logger.debug(`[PinnedManager] Context limit: ${this.contextLimit}`);
    } catch (err) {
      if (isExpectedOpencodeUnavailableError(err)) {
        logger.warn("[PinnedManager] OpenCode server unavailable; using default context limit");
      } else {
        logger.error("[PinnedManager] Error fetching context limit:", err);
      }
      this.contextLimit = DEFAULT_CONTEXT_LIMIT;
      this.state.tokensLimit = this.contextLimit;
    }
  }

  /**
   * Format the pinned message text
   */
  private formatMessage(): string {
    const currentModel = getStoredModel();
    const modelName = formatModelDisplayName(currentModel.providerID, currentModel.modelID);
    const projectDisplayName = this.state.projectBranch
      ? `${this.state.projectPath}: ${this.state.projectBranch}`
      : this.state.projectPath;

    const lines = [
      `${this.state.sessionTitle}`,
      t("pinned.line.project", { project: projectDisplayName }),
    ];

    if (this.state.projectWorktreePath) {
      lines.push(t("pinned.line.worktree", { worktree: this.state.projectWorktreePath }));
    }

    lines.push(t("pinned.line.model", { model: modelName }));

    lines.push(formatContextLine(this.state.tokensUsed, this.state.tokensLimit));

    if (this.state.cost !== undefined && this.state.cost !== null) {
      lines.push(formatCostLine(this.state.cost));
    }

    if (this.state.subagents.length > 0) {
      const running = this.state.subagents.filter(
        (s) => s.status === "running" || s.status === "pending",
      ).length;
      const completed = this.state.subagents.filter((s) => s.status === "completed").length;
      const errors = this.state.subagents.filter((s) => s.status === "error").length;

      const parts: string[] = [];
      if (running > 0) parts.push(`${running} 🔄`);
      if (completed > 0) parts.push(`${completed} ✅`);
      if (errors > 0) parts.push(`${errors} ❌`);
      lines.push("");
      lines.push(t("pinned.line.agents", { status: parts.join(" · ") }));
    }

    if (this.state.changedFiles.length > 0) {
      const maxFiles = 10;
      const total = this.state.changedFiles.length;
      const filesToShow = this.state.changedFiles.slice(0, maxFiles);

      lines.push("");
      lines.push(t("pinned.files.title", { count: total }));

      for (const f of filesToShow) {
        const relativePath = this.makeRelativePath(f.file);
        const parts = [];
        if (f.additions > 0) parts.push(`+${f.additions}`);
        if (f.deletions > 0) parts.push(`-${f.deletions}`);
        const diffStr = parts.length > 0 ? ` (${parts.join(" ")})` : "";
        lines.push(t("pinned.files.item", { path: relativePath, diff: diffStr }));
      }

      if (total > maxFiles) {
        lines.push(t("pinned.files.more", { count: total - maxFiles }));
      }
    }

    return lines.join("\n");
  }

  /**
   * Build the subagent logs inline keyboard when subagents are active.
   * Shows a single 📋 Logs button.
   * Returns undefined when there are no subagents.
   */
  private getSubagentKeyboard(): InlineKeyboard | undefined {
    if (this.state.subagents.length === 0) {
      return undefined;
    }
    return new InlineKeyboard().text("📋 Logs", SUBAGENT_LOGS_CALLBACK);
  }

  /**
   * Format subagent status logs for the 📋 Logs button.
   * Returns one line per subagent with description, status, and duration.
   */
  getSubagentLogsText(): string | null {
    if (this.state.subagents.length === 0) {
      return null;
    }

    const lines: string[] = [];
    for (const sa of this.state.subagents) {
      const now = Date.now();
      const elapsed = this.formatDuration(
        sa.status === "running" || sa.status === "pending"
          ? now - sa.createdAt
          : sa.updatedAt - sa.createdAt,
      );
      const desc = sa.description ? `— ${sa.description}` : "";

      if (sa.status === "running" || sa.status === "pending") {
        const tool = sa.currentTool?.trim() ? ` | ${sa.currentTool}` : "";
        lines.push(`🔄 ${desc} (${elapsed})${tool}`);
      } else if (sa.status === "completed") {
        lines.push(`✅ ${desc} (${elapsed})`);
      } else if (sa.status === "error") {
        const errMsg = sa.terminalMessage?.trim() ? ` — ${sa.terminalMessage}` : "";
        lines.push(`❌ ${desc} (${elapsed})${errMsg}`);
      }
    }

    if (lines.length === 0) {
      return null;
    }

    const TELEGRAM_MESSAGE_LIMIT = 4096;
    const text = lines.join("\n");
    if (text.length <= TELEGRAM_MESSAGE_LIMIT) {
      return text;
    }

    return text.slice(0, TELEGRAM_MESSAGE_LIMIT - 10) + "\n...";
  }

  /**
   * Create and pin a new status message
   */
  private async createPinnedMessage(): Promise<void> {
    if (!this.api || !this.chatId) {
      logger.warn("[PinnedManager] API or chatId not initialized");
      return;
    }

    try {
      const text = this.formatMessage();
      const keyboard = this.getSubagentKeyboard();

      // Send new message
      const sentMessage = keyboard
        ? await this.api.sendMessage(this.chatId, text, { reply_markup: keyboard })
        : await this.api.sendMessage(this.chatId, text);

      this.state.messageId = sentMessage.message_id;
      this.state.chatId = this.chatId;
      this.state.lastUpdated = Date.now();
      this.lastRenderedMessageText = text;

      // Save to settings for persistence
      setPinnedMessageId(sentMessage.message_id);

      // Pin the message (silently)
      await this.api.pinChatMessage(this.chatId, sentMessage.message_id, {
        disable_notification: true,
      });

      logger.info(`[PinnedManager] Created and pinned message: ${sentMessage.message_id}`);
    } catch (err) {
      logger.error("[PinnedManager] Error creating pinned message:", err);
    }
  }

  /**
   * Update existing pinned message text
   */
  public async updatePinnedMessage(forceUpdate: boolean = false): Promise<void> {
    if (!this.api || !this.chatId || !this.state.messageId) {
      return;
    }

    this.pendingUpdate = true;
    if (forceUpdate) {
      this.pendingForceUpdate = true;
    }

    if (this.updateTask) {
      await this.updateTask;
      return;
    }

    this.updateTask = this.flushPendingPinnedUpdates().finally(() => {
      this.updateTask = null;
    });

    await this.updateTask;
  }

  private async flushPendingPinnedUpdates(): Promise<void> {
    while (this.pendingUpdate) {
      this.pendingUpdate = false;
      const shouldForceUpdate = this.pendingForceUpdate;
      this.pendingForceUpdate = false;

      if (!this.api || !this.chatId || !this.state.messageId) {
        return;
      }

      // Minimum interval throttle — don't call editMessageText more often than once per 3s
      const timeSinceLastUpdate = Date.now() - this.lastSuccessfulUpdateTime;
      if (this.lastSuccessfulUpdateTime > 0 && timeSinceLastUpdate < PinnedMessageManager.MIN_UPDATE_INTERVAL_MS) {
        const waitMs = PinnedMessageManager.MIN_UPDATE_INTERVAL_MS - timeSinceLastUpdate;
        this.pendingUpdate = true;
        logger.debug(`[PinnedManager] Throttling pinned update, waiting ${waitMs}ms`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }

      const text = this.formatMessage();

      if (!shouldForceUpdate && text === this.lastRenderedMessageText) {
        logger.debug("[PinnedManager] Skipping pinned update: message content unchanged");
        continue;
      }

      // Check global rate-limit cooldown before making the API call
      if (isTelegramRateLimited()) {
        const cooldownMs = getTelegramRateLimitCooldownMs();
        logger.warn(
          `[PinnedManager] Rate-limited (cooldown ${cooldownMs}ms), waiting...`,
        );
        this.pendingUpdate = true;
        // Await the cooldown instead of returning — prevents tight re-entry loop
        // that flooded logs with thousands of "Rate-limited" warnings.
        await new Promise((resolve) => setTimeout(resolve, cooldownMs + 500));
        continue;
      }

      try {
        const keyboard = this.getSubagentKeyboard();
        if (keyboard) {
          await this.api.editMessageText(this.chatId, this.state.messageId, text, {
            reply_markup: keyboard,
          });
        } else {
          await this.api.editMessageText(this.chatId, this.state.messageId, text);
        }
        this.lastSuccessfulUpdateTime = Date.now();
        this.state.lastUpdated = Date.now();
        this.lastRenderedMessageText = text;

        logger.debug(`[PinnedManager] Updated pinned message: ${this.state.messageId}`);

        // Trigger keyboard update callback
        if (this.onKeyboardUpdateCallback && this.state.tokensLimit > 0) {
          setImmediate(() => {
            this.onKeyboardUpdateCallback!(this.state.tokensUsed, this.state.tokensLimit);
          });
        }
      } catch (err: unknown) {
        const errorMessage =
          err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();

        // GrammyError может иметь error_code 429 и description с "Too Many Requests",
        // но .message — "Call to 'editMessageText' failed!" — БЕЗ слова 429.
        // Проверяем и .error_code на объекте ошибки.
        const errorCode =
          typeof err === "object" && err !== null
            ? (err as Record<string, unknown>).error_code
            : undefined;
        const is429 =
          errorCode === 429 ||
          errorMessage.includes("429") ||
          errorMessage.includes("too many requests");

        // Handle "message is not modified" error silently
        if (!is429 && errorMessage.includes("message is not modified")) {
          this.lastRenderedMessageText = text;
          continue;
        }

        // Handle "message to edit not found" - recreate
        if (!is429 && errorMessage.includes("message to edit not found")) {
          logger.warn("[PinnedManager] Pinned message was deleted, recreating...");
          this.state.messageId = null;
          this.lastRenderedMessageText = null;
          this.pendingForceUpdate = false;
          clearPinnedMessageId();
          await this.createPinnedMessage();
          continue;
        }

        // Handle 429 Too Many Requests — set global cooldown and wait
        if (is429) {
          const retryAfterMs = getTelegramRetryAfterMs(err, 5_000);
          if (retryAfterMs !== null) {
            setTelegramRateLimitCooldown(retryAfterMs);
            logger.warn(
              `[PinnedManager] 429 rate-limited for ${Math.round(retryAfterMs / 1000)}s, waiting...`,
            );
          }
          // Re-set pending flag and await cooldown instead of returning —
          // prevents tight re-entry loop that flooded logs.
          this.pendingUpdate = true;
          const waitMs = retryAfterMs ?? 5_000;
          await new Promise((resolve) => setTimeout(resolve, waitMs + 500));
          continue;
        }

        logger.error("[PinnedManager] Error updating pinned message:", err);
      }
    }
  }

  /**
   * Unpin old message before creating new one
   */
  private async unpinOldMessage(): Promise<void> {
    if (!this.api || !this.chatId) {
      return;
    }

    try {
      // Unpin all messages (ensures clean state)
      await this.api.unpinAllChatMessages(this.chatId).catch(() => {});

      this.state.messageId = null;
      this.lastRenderedMessageText = null;
      this.pendingUpdate = false;
      this.pendingForceUpdate = false;
      clearPinnedMessageId();

      logger.debug("[PinnedManager] Unpinned old messages");
    } catch (err) {
      logger.error("[PinnedManager] Error unpinning messages:", err);
    }
  }

  /**
   * Inject subagents from a crash snapshot.
   * Used when the bot restarts and subagents were lost.
   */
  injectCrashSubagents(subagents: SubagentDisplayInfo[]): void {
    this.state.subagents = subagents;
    this.toggleSubagentTimer(subagents);
    void this.updatePinnedMessage();
  }

  /**
   * Get current state (for debugging/status)
   */
  getState(): PinnedMessageState {
    return { ...this.state };
  }

  /**
   * Check if manager is initialized
   */
  isInitialized(): boolean {
    return this.api !== null && this.chatId !== null;
  }

  /**
   * Clear pinned message (when switching projects)
   */
  async clear(): Promise<void> {
    if (!this.api || !this.chatId) {
      // Just reset state if not initialized
      this.state.messageId = null;
      this.state.sessionId = null;
      this.state.sessionTitle = t("pinned.default_session_title");
      this.state.attachActive = false;
      this.state.attachBusy = false;
      this.state.tokensUsed = 0;
      this.state.tokensLimit = 0;
      this.state.projectPath = "";
      this.state.projectBranch = null;
      this.state.projectWorktreePath = null;
      this.state.changedFiles = [];
      this.state.subagents = [];
      this.state.subagentResolvedAt = undefined;
      this.lastRenderedMessageText = null;
      this.pendingUpdate = false;
      this.pendingForceUpdate = false;
      this.stopSubagentTimer();
      clearPinnedMessageId();
      return;
    }

    try {
      // Unpin all messages
      await this.api.unpinAllChatMessages(this.chatId).catch(() => {});

      // Reset state
      this.state.messageId = null;
      this.state.sessionId = null;
      this.state.sessionTitle = t("pinned.default_session_title");
      this.state.attachActive = false;
      this.state.attachBusy = false;
      this.state.projectPath = "";
      this.state.projectBranch = null;
      this.state.projectWorktreePath = null;
      this.state.tokensUsed = 0;
      this.state.tokensLimit = 0;
      this.state.changedFiles = [];
      this.state.subagents = [];
      this.state.subagentResolvedAt = undefined;
      this.lastRenderedMessageText = null;
      this.pendingUpdate = false;
      this.pendingForceUpdate = false;
      this.stopSubagentTimer();
      clearPinnedMessageId();

      logger.info("[PinnedManager] Cleared pinned message state");
    } catch (err) {
      logger.error("[PinnedManager] Error clearing pinned message:", err);
    }
  }
}

export const pinnedMessageManager = new PinnedMessageManager();
