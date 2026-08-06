import fs from "node:fs";
import path from "node:path";
import { resolveRuntimeMode, setRuntimeMode } from "./runtime/mode.js";
import { getRuntimePaths } from "./runtime/paths.js";

const EXIT_RUNTIME_ERROR = 1;
const EXIT_INVALID_ARGS = 2;
const CRASH_LOG_FILE_NAME = "bot-crash.log";

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}\n${error.stack ?? ""}`;
  }
  return String(error);
}

/**
 * Path of the crash record file — sits next to the regular bot logs so a
 * "quiet death" (process died without a visible [FATAL] in stdout, e.g. when
 * started via `cmd /c` from a hidden window) becomes visible to the watchdog
 * and to diagnostics.
 */
function crashLogFilePath(): string {
  return path.join(getRuntimePaths().logsDirPath, CRASH_LOG_FILE_NAME);
}

/**
 * Best-effort synchronous append to the crash record file. Must never throw
 * and must never use console.* / process.exit() — those can EPIPE-recursively
 * fail inside error handlers (see the EPIPE guard note below).
 */
function writeCrashRecord(message: string): void {
  try {
    fs.mkdirSync(path.dirname(crashLogFilePath()), { recursive: true });
    fs.appendFileSync(crashLogFilePath(), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // crash record is best-effort only — swallow all write errors
  }
}

/**
 * Synchronous stderr-write guard. Must avoid console.* and process.exit()
 * because they can throw EPIPE (pipe closed by PM2/console) — which would
 * cause infinite recursion in the handler itself.
 */
function safeStderr(message: string): void {
  try {
    process.stderr.write(message);
  } catch {
    // EPIPE or any write error — swallow silently to prevent recursion
  }
}

/**
 * EPIPE guard: must be the FIRST line in any uncaughtException/
 * unhandledRejection handler to prevent infinite recursion when
 * the parent process (PM2) closes its stdout/stderr pipes.
 *
 * See ~/.agents/skills/guard-nodejs-uncaughtexception-epipe/SKILL.md
 */
function isEpipe(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === "EPIPE";
}

process.on("uncaughtException", (error: Error) => {
  // EPIPE guard — first line, no logging
  if (isEpipe(error)) {
    process.exitCode = 1;
    return;
  }

  const message = `[FATAL] Uncaught exception: ${formatError(error)}`;
  safeStderr(`${message}\n`);
  writeCrashRecord(message);
  process.exitCode = 1;
});

process.on("unhandledRejection", (reason: unknown) => {
  // EPIPE guard — first line, no logging
  if (isEpipe(reason)) {
    process.exitCode = 1;
    return;
  }

  const message = `[FATAL] Unhandled rejection: ${formatError(reason)}`;
  safeStderr(`${message}\n`);
  writeCrashRecord(message);
  process.exitCode = 1;
});

async function main(): Promise<void> {
  const modeResult = resolveRuntimeMode({
    defaultMode: "sources",
    argv: process.argv.slice(2),
  });

  if (modeResult.error) {
    process.stderr.write(`${modeResult.error}\n`);
    process.exit(EXIT_INVALID_ARGS);
    return;
  }

  setRuntimeMode(modeResult.mode);

  const { initializeLogger } = await import("./utils/logger.js");
  await initializeLogger();

  const { startBotApp } = await import("./app/bootstrap/start-bot-app.js");
  await startBotApp();
}

void main().catch((error: unknown) => {
  safeStderr(`Failed to start bot: ${formatError(error)}\n`);
  process.exit(EXIT_RUNTIME_ERROR);
});
