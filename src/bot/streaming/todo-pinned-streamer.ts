import { logger } from "../../utils/logger.js";
import {
  isTelegramRateLimited,
  getTelegramRateLimitCooldownMs,
} from "../../utils/telegram-rate-limit-retry.js";

interface TodoItem {
  content: string;
  status: "completed" | "in_progress" | "pending";
}

interface TodoPinnedStreamerCallbacks {
  sendText: (sessionId: string, text: string) => Promise<number>;
  editText: (sessionId: string, messageId: number, text: string) => Promise<void>;
  deleteMessage: (sessionId: string, messageId: number) => Promise<void>;
  pinMessage: (messageId: number) => Promise<void>;
}

interface PinnedState {
  sessionId: string;
  messageId: number;
  text: string;
}

interface PendingUpdate {
  sessionId: string;
  text: string;
}

const STATUS_TO_MARKER: Record<string, string> = {
  completed: "✅",
  in_progress: "🔄",
  pending: "🔲",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatTodosHtml(todos: TodoItem[]): string {
  if (!todos || todos.length === 0) {
    return "";
  }

  const lines: string[] = [];
  for (const todo of todos) {
    const marker = STATUS_TO_MARKER[todo.status] ?? "🔲";
    const escapedContent = escapeHtml(todo.content);
    if (todo.status === "completed") {
      lines.push(`<s>${marker} ${escapedContent}</s>`);
    } else {
      lines.push(`${marker} ${escapedContent}`);
    }
  }
  const header = todos.some((t) => t.status === "in_progress" || t.status === "pending")
    ? "📋 <b>Список задач:</b>"
    : "📋 <b>Список задач:</b>  (все выполнены 🎉)";
  return `${header}\n\n${lines.join("\n")}`;
}

class TodoPinnedStreamer {
  private sendText: (sessionId: string, text: string) => Promise<number>;
  private editText: (sessionId: string, messageId: number, text: string) => Promise<void>;
  private deleteMessage: (sessionId: string, messageId: number) => Promise<void>;
  private pinMessage: (messageId: number) => Promise<void>;
  private state: PinnedState | null = null;
  private pendingUpdate: PendingUpdate | null = null;
  private updateTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly throttleMs = 3000;

  constructor(callbacks: TodoPinnedStreamerCallbacks) {
    this.sendText = callbacks.sendText;
    this.editText = callbacks.editText;
    this.deleteMessage = callbacks.deleteMessage;
    this.pinMessage = callbacks.pinMessage;
  }

  /**
   * Update (or create) the pinned todo message for a session.
   */
  update(sessionId: string, todos: TodoItem[]): void {
    const text = formatTodosHtml(todos);
    if (!text) {
      this.clear(sessionId, "empty_todos");
      return;
    }

    // Schedule a throttled update
    if (this.pendingUpdate) {
      this.pendingUpdate.text = text;
      return;
    }

    this.pendingUpdate = { sessionId, text };

    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
    }

    this.updateTimer = setTimeout(() => {
      this.updateTimer = null;
      const pending = this.pendingUpdate;
      this.pendingUpdate = null;
      if (!pending) return;
      this.flush(pending.sessionId, pending.text);
    }, this.throttleMs);
  }

  private async flush(sessionId: string, text: string): Promise<void> {
    // Check global rate-limit cooldown before making API calls
    if (isTelegramRateLimited()) {
      const cooldownMs = getTelegramRateLimitCooldownMs();
      logger.warn(
        `[TodoPinned] Telegram rate-limited (cooldown ${cooldownMs}ms), deferring todo update`,
      );
      // Re-schedule flush after cooldown
      this.updateTimer = setTimeout(() => {
        this.updateTimer = null;
        this.flush(sessionId, text).catch((e) =>
          logger.error("[TodoPinned] Deferred flush failed:", e),
        );
      }, cooldownMs + 500);
      return;
    }

    try {
      if (this.state && this.state.sessionId === sessionId && this.state.messageId) {
        // Edit existing pinned message
        await this.editText(sessionId, this.state.messageId, text);
        this.state.text = text;
        logger.debug(`[TodoPinned] Updated message: ${this.state.messageId}`);
      } else {
        // Send new message and pin it
        const messageId = await this.sendText(sessionId, text);
        this.state = { sessionId, messageId, text };
        try {
          await this.pinMessage(messageId);
          logger.debug(`[TodoPinned] Sent and pinned message: ${messageId}`);
        } catch (pinErr) {
          logger.warn("[TodoPinned] Failed to pin message:", pinErr);
        }
      }
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (errMsg.includes("message is not modified")) {
        return;
      }
      if (
        errMsg.includes("message to edit not found") ||
        errMsg.includes("message to delete")
      ) {
        // Message was deleted — reset and retry
        this.state = null;
        logger.warn("[TodoPinned] Message gone, re-sending...");
        try {
          const messageId = await this.sendText(sessionId, text);
          this.state = { sessionId, messageId, text };
          try {
            await this.pinMessage(messageId);
          } catch (pinErr) {
            logger.warn("[TodoPinned] Failed to pin message (after re-send):", pinErr);
          }
        } catch (sendErr) {
          logger.error("[TodoPinned] Failed to re-send after message loss:", sendErr);
        }
        return;
      }
      logger.error("[TodoPinned] Failed to sync:", err);
    }
  }

  /**
   * Clear todo state for a session (unpin / delete message).
   */
  async clear(sessionId: string, reason: string): Promise<void> {
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
      this.updateTimer = null;
    }
    this.pendingUpdate = null;

    if (!this.state || this.state.sessionId !== sessionId) {
      return;
    }

    const messageId = this.state.messageId;
    this.state = null;

    if (messageId) {
      try {
        await this.deleteMessage(sessionId, messageId);
      } catch {
        logger.debug(`[TodoPinned] Delete ignored (already gone): reason=${reason}`);
      }
    }
    logger.debug(`[TodoPinned] Cleared: session=${sessionId}, reason=${reason}`);
  }

  /**
   * Clear all state (no session filtering).
   */
  async clearAll(reason: string): Promise<void> {
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
      this.updateTimer = null;
    }
    this.pendingUpdate = null;

    if (!this.state) {
      return;
    }

    const messageId = this.state.messageId;
    const sessionId = this.state.sessionId;
    this.state = null;

    if (messageId) {
      try {
        await this.deleteMessage(sessionId, messageId);
      } catch {
        logger.debug(`[TodoPinned] Delete ignored in clearAll: reason=${reason}`);
      }
    }
    logger.debug(`[TodoPinned] clearAll: session=${sessionId}, reason=${reason}`);
  }
}

export { TodoPinnedStreamer, formatTodosHtml };
export type { TodoItem };
