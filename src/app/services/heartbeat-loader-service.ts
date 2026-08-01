import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

import { logger } from "../../utils/logger.js";
import { parseTaskSchedule } from "./scheduled-task-schedule-parser-service.js";
import {
  addScheduledTask,
  listScheduledTasks,
  removeScheduledTask,
} from "../stores/scheduled-task-store.js";
import { scheduledTaskRuntime } from "./scheduled-task-runtime-service.js";
import { getStoredModel } from "./model-selection-service.js";
import { createScheduledTaskModel, type ParsedTaskSchedule, type ScheduledTask } from "../types/scheduled-task.js";

const HEARTBEAT_FILENAME = "HEARTBEAT.md";
const HEARTBEAT_TASK_ID_PREFIX = "heartbeat-";
const HEARTBEAT_PROJECT_ID = "heartbeat";
const HEARTBEAT_PROJECT_NAME = "Heartbeat";

interface HeartbeatEntry {
  scheduleText: string;
  title: string;
  prompt: string;
}

/**
 * Parse HEARTBEAT.md content into schedule entries.
 * Only entries with `### {schedule} — {title}` format and time-like
 * schedule text are extracted. Procedural headings are skipped.
 */
function parseHeartbeatContent(content: string): HeartbeatEntry[] {
  const entries: HeartbeatEntry[] = [];
  const lines = content.split("\n");
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  for (const rawLine of lines) {
    const headingMatch = rawLine.match(/^###\s+(.+)$/);
    if (headingMatch) {
      // Flush previous section
      if (currentHeading) {
        const entry = processHeading(currentHeading, currentBody);
        if (entry) entries.push(entry);
      }
      currentHeading = headingMatch[1].trim();
      currentBody = [];
    } else if (currentHeading) {
      currentBody.push(rawLine);
    }
  }

  // Flush last section
  if (currentHeading) {
    const entry = processHeading(currentHeading, currentBody);
    if (entry) entries.push(entry);
  }

  return entries;
}

/**
 * Process a single `###` heading and its body.
 * Returns null if the heading is not a schedule entry.
 */
function processHeading(heading: string, body: string[]): HeartbeatEntry | null {
  // Format: "6:45 AM — Morning Briefing" or "Every 60 Minutes — Lead Alert"
  const sepMatch = heading.match(/^(.+?)\s*[—–-]\s*(.+)$/);
  if (!sepMatch) return null;

  const scheduleText = sepMatch[1].trim();
  const title = sepMatch[2].trim();

  if (!isSchedulePattern(scheduleText)) return null;

  // Collect non-empty, non-code lines from body
  const bulletLines = body
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("```") && !line.startsWith("|"));

  if (bulletLines.length === 0) return null;

  return {
    scheduleText,
    title,
    prompt: [`HEARTBEAT: ${title}`, "", ...bulletLines].join("\n"),
  };
}

/**
 * Check if text looks like a schedule pattern.
 * Matches: "6:45 AM", "18:00", "Every 60 minutes", "Every Monday 9:00 AM", etc.
 */
function isSchedulePattern(text: string): boolean {
  // Contains a time pattern: "6:45 AM", "18:00"
  if (/\d{1,2}:\d{2}\s*(?:AM|PM)?/i.test(text)) return true;
  // Starts with "Every" — covers periodic schedules in any language suffix
  if (/^every\s+/i.test(text)) return true;
  return false;
}

/**
 * Deterministic ID for a HEARTBEAT entry.
 * Used for deduplication across bot restarts.
 */
function computeEntryId(scheduleText: string, title: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${scheduleText}|${title}`)
    .digest("hex")
    .slice(0, 12);
  return `${HEARTBEAT_TASK_ID_PREFIX}${hash}`;
}

/**
 * Build a ScheduledTask from a parsed HEARTBEAT entry.
 */
function buildTask(
  entry: HeartbeatEntry,
  projectId: string,
  projectWorktree: string,
  schedule: ParsedTaskSchedule,
): ScheduledTask {
  const now = new Date().toISOString();
  const id = computeEntryId(entry.scheduleText, entry.title);
  const model = createScheduledTaskModel(getStoredModel());

  const base = {
    id,
    projectId,
    projectWorktree,
    model,
    scheduleText: entry.scheduleText,
    scheduleSummary: schedule.summary,
    timezone: schedule.timezone,
    prompt: entry.prompt,
    createdAt: now,
    nextRunAt: schedule.nextRunAt,
    lastRunAt: null,
    runCount: 0,
    lastStatus: "idle" as const,
    lastError: null,
  };

  if (schedule.kind === "cron") {
    return { ...base, kind: "cron" as const, cron: schedule.cron };
  }

  return { ...base, kind: "once" as const, runAt: schedule.runAt };
}

/**
 * Load HEARTBEAT.md from the user's home directory and register
 * all schedule entries as ScheduledTask in the runtime.
 *
 * Safe to call multiple times — handles deduplication and cleanup
 * of removed entries.
 */
export async function loadHeartbeatSchedule(): Promise<void> {
  const heartbeatPath = path.resolve(os.homedir(), HEARTBEAT_FILENAME);

  // 1. Read HEARTBEAT.md
  let content: string;
  try {
    content = await fs.readFile(heartbeatPath, "utf-8");
  } catch (error) {
    logger.info(`[HeartbeatLoader] HEARTBEAT.md not found at ${heartbeatPath}, skipping`);
    return;
  }

  // 2. Parse entries
  const entries = parseHeartbeatContent(content);
  if (entries.length === 0) {
    logger.info("[HeartbeatLoader] No schedule entries found in HEARTBEAT.md");
    return;
  }

  // 3. Use dedicated heartbeat project (independent of current user project)
  const heartbeatProject = {
    id: HEARTBEAT_PROJECT_ID,
    worktree: os.homedir(),
    name: HEARTBEAT_PROJECT_NAME,
  };

  logger.info(
    `[HeartbeatLoader] Found ${entries.length} entries in HEARTBEAT.md (project: ${heartbeatProject.id})`,
  );

  // 4. Build index of existing heartbeat tasks
  const existingTasks = listScheduledTasks();
  const existingHeartbeatTasks = new Map(
    existingTasks
      .filter((t) => t.id.startsWith(HEARTBEAT_TASK_ID_PREFIX))
      .map((t) => [t.id, t] as [string, ScheduledTask]),
  );
  const newEntryIds = new Set(entries.map((e) => computeEntryId(e.scheduleText, e.title)));

  // 5. Remove tasks that no longer exist in HEARTBEAT.md
  for (const [existingId] of existingHeartbeatTasks) {
    if (!newEntryIds.has(existingId)) {
      await removeScheduledTask(existingId);
      scheduledTaskRuntime.removeTask(existingId);
      logger.info(`[HeartbeatLoader] Removed obsolete task: ${existingId}`);
    }
  }

  // 6. Add or update entries
  for (const entry of entries) {
    const entryId = computeEntryId(entry.scheduleText, entry.title);
    const existingTask = existingHeartbeatTasks.get(entryId);

    // Skip unchanged tasks — runtime already recovered them
    if (
      existingTask &&
      existingTask.prompt === entry.prompt &&
      existingTask.scheduleText === entry.scheduleText
    ) {
      continue;
    }

    // Parse schedule (new regex fallback handles it locally most of the time)
    try {
      const parsedSchedule = await parseTaskSchedule(
        entry.scheduleText,
        heartbeatProject.worktree,
      );

      // Skip one-off tasks scheduled in the past — stale checkpoints/notes
      // that parse as schedules (e.g. "### 2026-07-15 16:00 — ...") would
      // otherwise register as once-tasks that will never run.
      if (parsedSchedule.kind === "once" && new Date(parsedSchedule.runAt).getTime() <= Date.now()) {
        logger.info(
          `[HeartbeatLoader] Skipping past one-off entry: "${entry.title}" (${entry.scheduleText})`,
        );
        continue;
      }

      const task = buildTask(
        entry,
        heartbeatProject.id,
        heartbeatProject.worktree,
        parsedSchedule,
      );

      // Replace existing task in store, then register in runtime
      if (existingTask) {
        await removeScheduledTask(entryId);
      }
      await addScheduledTask(task);
      scheduledTaskRuntime.registerTask(task);
      logger.info(
        `[HeartbeatLoader] Registered task: "${entry.title}" (${entry.scheduleText})`,
      );
    } catch (error) {
      logger.error(
        `[HeartbeatLoader] Failed to parse schedule for "${entry.title}":`,
        error,
      );
    }
  }
}

/**
 * Reload HEARTBEAT schedule (for runtime re-trigger, e.g. on project switch).
 */
export async function reloadHeartbeatSchedule(): Promise<void> {
  logger.info("[HeartbeatLoader] Reloading HEARTBEAT schedule...");
  await loadHeartbeatSchedule();
}
