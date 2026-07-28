import { Event, ToolState } from "@opencode-ai/sdk/v2";
import type { CodeFileData } from "../formatters/summary-formatter.js";
import { normalizePathForDisplay, prepareCodeFile } from "../formatters/summary-formatter.js";
import type { Question } from "../types/question.js";
import type { PermissionRequest } from "../types/permission.js";
import type { FileChange } from "../types/summary.js";

export interface SummaryInfo {
  sessionId: string;
  text: string;
  messageCount: number;
  lastUpdated: number;
}

export interface MessageCompletionInfo {
  agent?: string;
  providerID?: string;
  modelID?: string;
  createdAt?: number;
  completedAt?: number;
}

type MessageCompleteCallback = (
  sessionId: string,
  messageId: string,
  messageText: string,
  completionInfo: MessageCompletionInfo,
) => void;

type MessagePartialCallback = (sessionId: string, messageId: string, messageText: string) => void;

export interface ThinkingSection {
  id: string;
  title?: string;
  text: string;
}

export interface ThinkingUpdate {
  sessionId: string;
  messageId: string;
  sections: ThinkingSection[];
  isFirstUpdate: boolean;
}

type ExternalUserInputCallback = (
  sessionId: string,
  messageId: string,
  messageText: string,
) => void | Promise<void>;

export interface MessagePartDeltaEventRaw {
  type: "message.part.delta";
  properties: {
    part?: {
      id?: string;
      sessionID?: string;
      messageID?: string;
      type?: string;
      text?: string;
    };
    sessionID?: string;
    messageID?: string;
    partID?: string;
    type?: string;
    delta?: string;
  };
}

export interface ToolInfo {
  sessionId: string;
  messageId: string;
  callId: string;
  tool: string;
  state: ToolState;
  input?: { [key: string]: unknown };
  title?: string;
  metadata?: { [key: string]: unknown };
  hasFileAttachment?: boolean;
}

export interface ToolFileInfo extends ToolInfo {
  hasFileAttachment: true;
  fileData: CodeFileData;
}

type ToolCallback = (toolInfo: ToolInfo) => void;

type RootToolUpdateCallback = (toolInfo: ToolInfo) => void;

type ToolFileCallback = (fileInfo: ToolFileInfo) => void;

type QuestionCallback = (questions: Question[], requestID: string, sessionId: string) => void;

type QuestionErrorCallback = () => void;

type ThinkingCallback = (update: ThinkingUpdate) => void;

type ThinkingFinishedCallback = (sessionId: string, messageId: string) => void;

export interface TokensInfo {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

type TokensCallback = (tokens: TokensInfo, isCompleted: boolean) => void;

type CostCallback = (cost: number) => void;

export type SubagentStatus = "pending" | "running" | "completed" | "error";

export interface SubagentInfo {
  cardId: string;
  sessionId: string | null;
  parentSessionId: string;
  agent: string;
  description: string;
  prompt: string;
  command?: string;
  status: SubagentStatus;
  providerID?: string;
  modelID?: string;
  tokens: TokensInfo;
  cost: number;
  currentTool?: string;
  currentToolInput?: { [key: string]: unknown };
  currentToolTitle?: string;
  terminalMessage?: string;
  createdAt: number;
  updatedAt: number;
}

type SubagentCallback = (sessionId: string, subagents: SubagentInfo[]) => void;

type SessionCompactedCallback = (sessionId: string, directory: string) => void;

type SessionErrorCallback = (sessionId: string, message: string) => void;

export interface SessionRetryInfo {
  sessionId: string;
  attempt?: number;
  message: string;
  next?: number;
}

type SessionRetryCallback = (retryInfo: SessionRetryInfo) => void;

type SessionIdleCallback = (sessionId: string) => void;

type PermissionCallback = (request: PermissionRequest) => void;

type SessionDiffCallback = (sessionId: string, diffs: FileChange[]) => void;

type FileChangeCallback = (change: FileChange) => void;

type ClearedCallback = () => void;

interface PreparedToolFileContext {
  fileData: CodeFileData | null;
  fileChange: FileChange | null;
}

export interface TextMessageState {
  orderedPartIds: string[];
  partTexts: Map<string, string>;
  optimisticUpdateCount: number;
}

export interface ThinkingMessageState {
  orderedPartIds: string[];
  sections: Map<string, ThinkingSection>;
}

interface SubagentState extends SubagentInfo {
  hasSubtaskMetadata: boolean;
  hasTaskToolMetadata: boolean;
  hasSessionTitleMetadata: boolean;
  createdAt: number;
}

export function extractFirstUpdatedFileFromTitle(title: string): string {
  for (const rawLine of title.split("\n")) {
    const line = rawLine.trim();
    if (line.length >= 3 && line[1] === " " && /[AMDURC]/.test(line[0])) {
      return line.slice(2).trim();
    }
  }
  return "";
}

export function countDiffChangesFromText(text: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;

  for (const line of text.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      additions++;
      continue;
    }

    if (line.startsWith("-") && !line.startsWith("---")) {
      deletions++;
    }
  }

  return { additions, deletions };
}

export function normalizeSnapshotValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeSnapshotValue(item));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entryValue]) => [key, normalizeSnapshotValue(entryValue)]),
    );
  }

  return value;
}

export type EventHandler<Args extends unknown[]> = (...args: Args) => void;

export class TypedEventEmitter<EventMap extends Record<string, unknown[]>> {
  private handlers = new Map<keyof EventMap, Set<EventHandler<unknown[]>>>();

  on<K extends keyof EventMap>(event: K, handler: (...args: EventMap[K]) => void): void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event)!.add(handler as EventHandler<unknown[]>);
  }

  off<K extends keyof EventMap>(event: K, handler: (...args: EventMap[K]) => void): void {
    this.handlers.get(event)?.delete(handler as EventHandler<unknown[]>);
  }

  protected emit<K extends keyof EventMap>(event: K, ...args: EventMap[K]): void {
    this.handlers.get(event)?.forEach((handler) => {
      handler(...args);
    });
  }

  removeAllListeners(): void {
    this.handlers.clear();
  }

  listenerCount<K extends keyof EventMap>(event: K): number {
    return this.handlers.get(event)?.size ?? 0;
  }
}
