import path from "node:path";
import { getRuntimePaths } from "../../runtime/paths.js";
import { logger } from "../../utils/logger.js";

export interface SubagentSnapshotEntry {
  cardId: string;
  description: string;
  status: "pending" | "running" | "completed" | "error";
  currentTool?: string;
  createdAt: number;
  updatedAt: number;
  terminalMessage?: string;
}

interface SubagentSnapshotData {
  sessionId: string;
  subagents: SubagentSnapshotEntry[];
  savedAt: number;
}

function getSnapshotPath(): string {
  return path.join(getRuntimePaths().appHome, "subagent-snapshot.json");
}

export async function saveSubagentSnapshot(
  sessionId: string,
  subagents: SubagentSnapshotEntry[],
): Promise<void> {
  if (subagents.length === 0) {
    await clearSubagentSnapshot();
    return;
  }

  try {
    const fs = await import("fs/promises");
    const data: SubagentSnapshotData = {
      sessionId,
      subagents,
      savedAt: Date.now(),
    };
    await fs.mkdir(path.dirname(getSnapshotPath()), { recursive: true });
    await fs.writeFile(getSnapshotPath(), JSON.stringify(data, null, 2));
  } catch (err) {
    logger.error("[SubagentSnapshot] Error saving snapshot:", err);
  }
}

export async function loadSubagentSnapshot(): Promise<SubagentSnapshotData | null> {
  try {
    const fs = await import("fs/promises");
    const content = await fs.readFile(getSnapshotPath(), "utf-8");
    return JSON.parse(content) as SubagentSnapshotData;
  } catch {
    return null;
  }
}

export async function clearSubagentSnapshot(): Promise<void> {
  try {
    const fs = await import("fs/promises");
    await fs.unlink(getSnapshotPath()).catch(() => {});
  } catch {
    // ignore
  }
}
