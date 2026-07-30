import { opencodeClient } from "../../opencode/client.js";
import { logger } from "../../utils/logger.js";
import {
  cleanupScheduledTaskSessionIgnores,
  registerScheduledTaskSessionIgnore,
} from "./scheduled-task-session-ignore-service.js";
import type { ParsedTaskSchedule } from "../types/scheduled-task.js";
import { computeNextCronRunAt } from "./scheduled-task-next-run-service.js";

const SCHEDULE_PARSE_SESSION_TITLE = "Scheduled task schedule parser";

function getLocalTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidIsoDatetime(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isValidTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function extractJsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Empty schedule parser response");
  }

  const directCandidates = [trimmed];
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    directCandidates.unshift(fencedMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    directCandidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of directCandidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try next candidate.
    }
  }

  throw new Error("Schedule parser returned invalid JSON");
}

function validateParsedSchedule(value: unknown): ParsedTaskSchedule {
  if (!isRecord(value)) {
    throw new Error("Schedule parser returned an invalid payload");
  }

  const kind = value.kind;
  const summary = value.summary;
  const timezone = value.timezone;
  const nextRunAt = value.nextRunAt;

  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error("Schedule summary is missing");
  }

  if (!isValidTimezone(timezone)) {
    throw new Error("Schedule timezone is invalid");
  }

  if (!isValidIsoDatetime(nextRunAt)) {
    throw new Error("Schedule nextRunAt is invalid");
  }

  if (kind === "cron") {
    if (typeof value.cron !== "string" || !value.cron.trim()) {
      throw new Error("Schedule cron expression is missing");
    }

    return {
      kind,
      cron: value.cron,
      timezone,
      summary: summary.trim(),
      nextRunAt,
    };
  }

  if (kind === "once") {
    if (!isValidIsoDatetime(value.runAt)) {
      throw new Error("Schedule runAt is invalid");
    }

    return {
      kind,
      runAt: value.runAt,
      timezone,
      summary: summary.trim(),
      nextRunAt,
    };
  }

  throw new Error("Schedule kind is invalid");
}

function parseSchedulePayload(rawText: string): ParsedTaskSchedule {
  const payload = extractJsonPayload(rawText);

  if (isRecord(payload) && typeof payload.error === "string" && payload.error.trim()) {
    throw new Error(payload.error.trim());
  }

  return validateParsedSchedule(payload);
}

function collectResponseText(
  parts: Array<{ type?: string; text?: string; ignored?: boolean }>,
): string {
  return parts
    .filter((part) => part.type === "text" && typeof part.text === "string" && !part.ignored)
    .map((part) => part.text)
    .join("")
    .trim();
}

function buildSchedulePrompt(scheduleText: string, timezone: string): string {
  const now = new Date().toISOString();

  return [
    "Parse the following natural-language task schedule and return JSON only.",
    "Do not use markdown, explanations, code fences, or any extra text.",
    `Assume the default timezone is ${timezone}.`,
    `Current date/time reference: ${now}.`,
    "Supported interpretations include recurring schedules and one-time schedules.",
    "If parsing succeeds, return exactly one JSON object with keys: kind, timezone, summary, nextRunAt, and either cron or runAt.",
    'Use kind="cron" for recurring schedules and kind="once" for one-time schedules.',
    "summary must be a concise human-readable description in the same language as the input.",
    "nextRunAt and runAt must be ISO 8601 timestamps with timezone offset.",
    'If parsing fails or input is ambiguous, return {"error":"short explanation"}.',
    "",
    `Input: ${scheduleText}`,
  ].join("\n");
}

// ─── Simple schedule patterns (no LLM needed) ──────────────────────────

// Days-of-week map for cron dayOfWeek field.
const DAY_OF_WEEK_MAP: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

/**
 * Parse a 12‑ or 24‑hour time string into hours and minutes.
 * Returns null on failure.
 *
 * Examples: "9:00 AM" → { h: 9, m: 0 }, "18:30" → { h: 18, m: 30 },
 *           "7:45 pm" → { h: 19, m: 45 }, "9:00" → { h: 9, m: 0 }.
 */
function parseTime(text: string): { h: number; m: number } | null {
  const trimmed = text.trim();

  // 12‑hour with AM/PM
  const ampmMatch = trimmed.match(
    /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i,
  );
  if (ampmMatch) {
    let h = Number.parseInt(ampmMatch[1], 10);
    const m = Number.parseInt(ampmMatch[2], 10);
    const mer = ampmMatch[3].toUpperCase();
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (mer === "PM" && h !== 12) h += 12;
    if (mer === "AM" && h === 12) h = 0;
    return { h, m };
  }

  // 24‑hour
  const h24Match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (h24Match) {
    const h = Number.parseInt(h24Match[1], 10);
    const m = Number.parseInt(h24Match[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return { h, m };
  }

  return null;
}

/**
 * Build a short summary for a cron schedule so the user sees something
 * meaningful in the UI (same language as the schedule text).
 */
function buildSimpleSummary(scheduleText: string): string {
  return `Heartbeat: ${scheduleText}`;
}

/**
 * Try to parse common schedule patterns without calling the OpenCode LLM.
 * Returns a ParsedTaskSchedule on success, or null if the text is not
 * recognised.
 *
 * Supported patterns:
 *   - "Every N minutes" / "Every N hours"
 *   - "H:MM AM/PM" / "H:MM"                     (daily)
 *   - "Every day at H:MM AM/PM"
 *   - "Every {day-name} H:MM AM/PM"
 *   - "Every {day-name} at H:MM AM/PM"
 */
function tryParseSimpleSchedule(
  scheduleText: string,
  timezone: string,
): ParsedTaskSchedule | null {
  const trimmed = scheduleText.trim();

  // ── 1. "Every N minutes" ───────────────────────────────────────────
  {
    const m = trimmed.match(/^every\s+(\d+)\s+minutes?\s*$/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n < 1) return null;
      const cron = `*/${n} * * * *`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  // ── 2. "Every N hours" ─────────────────────────────────────────────
  {
    const m = trimmed.match(/^every\s+(\d+)\s+hours?\s*$/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n < 1) return null;
      const cron = `0 */${n} * * *`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  // ── 3. "Every {day-name} [at] H:MM …" (weekly) ────────────────────
  {
    const m = trimmed.match(
      /^every\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|wed|thu|fri|sat)\s+(?:at\s+)?(.+)$/i,
    );
    if (m) {
      const dayName = m[1].toLowerCase();
      const dow = DAY_OF_WEEK_MAP[dayName];
      if (dow === undefined) return null;
      const time = parseTime(m[2]);
      if (!time) return null;
      const cron = `${time.m} ${time.h} * * ${dow}`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  // ── 4. "Every day at H:MM …" (daily) ──────────────────────────────
  {
    const m = trimmed.match(
      /^every\s+day\s+(?:at\s+)?(.+)$/i,
    );
    if (m) {
      const time = parseTime(m[1]);
      if (!time) return null;
      const cron = `${time.m} ${time.h} * * *`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  // ── 5. Standalone time "H:MM …" (daily) ───────────────────────────
  {
    // Only match if the entire text is a time — no extra words.
    const time = parseTime(trimmed);
    if (time) {
      const cron = `${time.m} ${time.h} * * *`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  // ── 6. "Every N days" ──────────────────────────────────────────────
  {
    const m = trimmed.match(/^every\s+(\d+)\s+days?\s*$/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n < 1) return null;
      // Every-N-days via day-of-month step (1, 1+N, 1+2N …).
      const cron = `0 0 */${n} * *`;
      const summary = buildSimpleSummary(trimmed);
      try {
        const nextRunAt = computeNextCronRunAt(cron, timezone);
        return { kind: "cron", cron, timezone, summary, nextRunAt };
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function parseTaskSchedule(
  scheduleText: string,
  directory: string,
): Promise<ParsedTaskSchedule> {
  const trimmedScheduleText = scheduleText.trim();
  if (!trimmedScheduleText) {
    throw new Error("Schedule text is empty");
  }

  const trimmedDirectory = directory.trim();
  if (!trimmedDirectory) {
    throw new Error("Schedule parser directory is empty");
  }

  const timezone = getLocalTimezone();

  // Try simple patterns first — no LLM needed.
  const simple = tryParseSimpleSchedule(trimmedScheduleText, timezone);
  if (simple) {
    const cronExpr = simple.kind === "cron" ? simple.cron : "once";
    logger.debug(
      `[ScheduledTaskScheduleParser] Simple schedule match: "${trimmedScheduleText}" → ${cronExpr}`,
    );
    return simple;
  }

  let sessionId: string | null = null;

  try {
    logger.debug(
      `[ScheduledTaskScheduleParser] Parsing schedule via LLM: directory=${trimmedDirectory}, textLength=${trimmedScheduleText.length}`,
    );
    await cleanupScheduledTaskSessionIgnores();

    const { data: session, error: createError } = await opencodeClient.session.create({
      directory: trimmedDirectory,
      title: SCHEDULE_PARSE_SESSION_TITLE,
    });

    if (createError || !session) {
      throw createError || new Error("Failed to create temporary schedule parser session");
    }

    sessionId = session.id;
    await registerScheduledTaskSessionIgnore(session.id);
    logger.debug(`[ScheduledTaskScheduleParser] Created temporary session: sessionId=${session.id}`);

    const { data: response, error: promptError } = await opencodeClient.session.prompt({
      sessionID: session.id,
      directory: session.directory,
      system:
        "You are a schedule parser. Your only job is to convert user schedule text into strict JSON output.",
      parts: [{ type: "text", text: buildSchedulePrompt(trimmedScheduleText, timezone) }],
    });

    if (promptError || !response) {
      throw promptError || new Error("Failed to parse schedule");
    }

    const responseText = collectResponseText(response.parts);
    logger.debug(
      `[ScheduledTaskScheduleParser] Received parser response: sessionId=${session.id}, textLength=${responseText.length}`,
    );
    if (!responseText) {
      throw new Error("Schedule parser returned an empty response");
    }

    return parseSchedulePayload(responseText);
  } finally {
    if (sessionId) {
      try {
        await opencodeClient.session.delete({ sessionID: sessionId });
      } catch (error) {
        logger.warn(
          `[ScheduledTaskScheduleParser] Failed to delete temporary session: sessionId=${sessionId}`,
          error,
        );
      }
    }
  }
}
