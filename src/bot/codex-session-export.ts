import fs from "node:fs/promises";
import path from "node:path";

export const DEFAULT_CODEX_SESSION_DIR = "C:\\Users\\Student\\.codex\\sessions";
export const DEFAULT_SESSION_EXPORT_DIR = "C:\\Users\\Student\\Knowledge-Base-Sessions";

interface CodexMessage {
  role: "User" | "Codex";
  text: string;
  timestamp: string;
}

export interface CodexSessionDocument {
  sessionId: string;
  fileName: string;
  markdown: string;
}

export interface CodexSessionExportOptions {
  sourceDir?: string;
  destinationDir?: string;
}

export interface CodexSessionExportStats {
  scanned: number;
  written: number;
  unchanged: number;
  skipped: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function sanitizeFilePart(value: string, maxLength: number): string {
  const sanitized = value
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  return (sanitized || "Codex session").slice(0, maxLength).trim();
}

function formatTimestamp(value: string): string {
  if (!value) return "?";
  return value.replace("T", " ").replace(/Z$/, "").slice(0, 19);
}

function getDate(value: string): string {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  return match?.[0] ?? "unknown";
}

export function convertCodexTranscriptToMarkdown(jsonl: string): CodexSessionDocument | null {
  let sessionId = "";
  let cwd = "";
  let sessionTimestamp = "";
  const messages: CodexMessage[] = [];

  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.trim()) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;

    const recordType = getString(parsed, "type");
    const timestamp = getString(parsed, "timestamp");
    const payload = parsed.payload;
    if (!isRecord(payload)) continue;

    if (recordType === "session_meta") {
      sessionId = getString(payload, "id") || sessionId;
      cwd = getString(payload, "cwd") || cwd;
      sessionTimestamp = timestamp || sessionTimestamp;
      continue;
    }

    if (recordType !== "event_msg") continue;
    const payloadType = getString(payload, "type");
    const message = getString(payload, "message").trim();
    if (!message) continue;

    if (payloadType === "user_message") {
      messages.push({ role: "User", text: message, timestamp });
    } else if (payloadType === "agent_message") {
      messages.push({ role: "Codex", text: message, timestamp });
    }
  }

  if (!sessionId || messages.length === 0) return null;

  const firstUserMessage = messages.find((message) => message.role === "User");
  const title = sanitizeFilePart(firstUserMessage?.text ?? "Codex session", 80);
  const firstTimestamp = sessionTimestamp || messages[0]?.timestamp || "";
  const lastTimestamp = messages[messages.length - 1]?.timestamp || firstTimestamp;
  const date = getDate(firstTimestamp);
  const sessionPrefix = sanitizeFilePart(sessionId.slice(0, 12), 12);
  const fileName = `${date}-Codex-${sessionPrefix}-${title}.md`;

  const lines = [
    `# ${date} — Codex — ${title}`,
    "",
    "- **Источник:** Codex",
    `- **Сессия:** \`${sessionId}\``,
    `- **Дата:** ${formatTimestamp(firstTimestamp)} — ${formatTimestamp(lastTimestamp)}`,
    `- **Сообщений:** ${messages.length}`,
    `- **Директория:** \`${cwd}\``,
    "",
    "---",
    "",
  ];

  for (const message of messages) {
    const label = message.role === "User" ? "🧑 User" : "🤖 Codex";
    lines.push(`### ${label} — ${formatTimestamp(message.timestamp)}`, "", message.text, "");
  }

  return {
    sessionId,
    fileName,
    markdown: `${lines.join("\n").trimEnd()}\n`,
  };
}

async function findTranscriptFiles(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return findTranscriptFiles(entryPath);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) return [entryPath];
      return [];
    }),
  );
  return nested.flat();
}

async function readExisting(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function exportCodexSessions(
  options: CodexSessionExportOptions = {},
): Promise<CodexSessionExportStats> {
  const sourceDir = options.sourceDir ?? DEFAULT_CODEX_SESSION_DIR;
  const destinationDir = options.destinationDir ?? DEFAULT_SESSION_EXPORT_DIR;
  const transcriptFiles = await findTranscriptFiles(sourceDir);
  const stats: CodexSessionExportStats = {
    scanned: transcriptFiles.length,
    written: 0,
    unchanged: 0,
    skipped: 0,
  };

  await fs.mkdir(destinationDir, { recursive: true });

  for (const transcriptPath of transcriptFiles) {
    const transcript = await fs.readFile(transcriptPath, "utf8");
    const document = convertCodexTranscriptToMarkdown(transcript);
    if (!document) {
      stats.skipped += 1;
      continue;
    }

    const outputPath = path.join(destinationDir, document.fileName);
    const existing = await readExisting(outputPath);
    if (existing === document.markdown) {
      stats.unchanged += 1;
      continue;
    }

    const temporaryPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temporaryPath, document.markdown, "utf8");
    await fs.rename(temporaryPath, outputPath);
    stats.written += 1;
  }

  return stats;
}
