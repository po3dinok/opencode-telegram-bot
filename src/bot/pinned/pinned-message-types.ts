import type { FileChange } from "../../app/types/summary.js";

export type { FileChange } from "../../app/types/summary.js";

/**
 * Token information from AssistantMessage
 */
export interface TokensInfo {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Minimal subagent info for pinned message display.
 * Derived from SubagentInfo in summary-aggregation-manager.ts.
 */
export interface SubagentDisplayInfo {
  cardId: string;
  description: string;
  status: "pending" | "running" | "completed" | "error";
  currentTool?: string;
  createdAt: number;
  updatedAt: number;
  terminalMessage?: string;
}

/**
 * State of the pinned status message
 */
export interface PinnedMessageState {
  messageId: number | null;
  chatId: number | null;
  sessionId: string | null;
  sessionTitle: string;
  attachActive: boolean;
  attachBusy: boolean;
  projectPath: string;
  projectBranch: string | null;
  projectWorktreePath: string | null;
  tokensUsed: number;
  tokensLimit: number;
  lastUpdated: number;
  changedFiles: FileChange[];
  cost?: number;
  subagents: SubagentDisplayInfo[];
  /**
   * Snapshot timestamp for duration refresh timer control.
   * Set when the last subagent completed/errored, cleared when all subagents clear.
   */
  subagentResolvedAt?: number;
}
