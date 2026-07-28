import { resolveRuntimeMode, setRuntimeMode } from "./runtime/mode.js";

const EXIT_RUNTIME_ERROR = 1;
const EXIT_INVALID_ARGS = 2;

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}\n${error.stack ?? ""}`;
  }
  return String(error);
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

  safeStderr(`[FATAL] Uncaught exception: ${formatError(error)}\n`);
  process.exitCode = 1;
});

process.on("unhandledRejection", (reason: unknown) => {
  // EPIPE guard — first line, no logging
  if (isEpipe(reason)) {
    process.exitCode = 1;
    return;
  }

  safeStderr(`[FATAL] Unhandled rejection: ${formatError(reason)}\n`);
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
