import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { logger } from "../utils/logger.js";

// ── Targets ──────────────────────────────────────────────────────────

interface WatchTarget {
  name: string;
  dir: string;
}

const WATCH_TARGETS: WatchTarget[] = [
  { name: "kb", dir: "C:\\Users\\Student\\Knowledge-Base" },
  { name: "sessions", dir: "C:\\Users\\Student\\Knowledge-Base-Sessions" },
  { name: "book-registry", dir: "C:\\Users\\Student\\Desktop\\Научная работа\\НИР\\реестр\\Реестр книг" },
];

const DEBOUNCE_MS = 5_000;
const EMBED_SCRIPT = "C:\\Users\\Student\\.opencode\\scripts\\qmd\\qmd-embed-mxbai.py";
const SESSION_EXPORT_SCRIPT = "C:\\Users\\Student\\.agents\\skills\\session-export\\export_session.py";
const SESSION_EXPORT_INTERVAL_MS = 15 * 60 * 1000; // раз в 15 минут (как в kb-watchdog.py)

// Full paths — the bot process PATH does NOT include the npm dir or Python,
// so bare "qmd"/"python" fail with spawn ENOENT (promoted tooling.qmd-update-winerror-file-not-found).
const QMD_BIN = "C:\\Users\\Student\\AppData\\Roaming\\npm\\qmd.cmd";
const PYTHON_BIN = "C:\\Program Files\\Python310\\python.exe";

// ── State ────────────────────────────────────────────────────────────

let watchers: fs.FSWatcher[] = [];
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let sessionExportTimer: ReturnType<typeof setInterval> | null = null;
let dirtyCollections = new Set<string>();
let running = false;

// ── Helpers ──────────────────────────────────────────────────────────

function execPromise(
  cmd: string,
  args: string[],
  opts?: { cwd?: string; timeout?: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts?.cwd,
        timeout: opts?.timeout ?? 300_000,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || stdout || error.message));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function scheduleUpdate(collectionName: string): void {
  dirtyCollections.add(collectionName);

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    runUpdate().catch((err) =>
      logger.error("[KB Watcher] Update cycle failed:", err),
    );
  }, DEBOUNCE_MS);
}

// Экспорт завершённых сессий opencode.db → Knowledge-Base-Sessions/
// (перенесено из kb-watchdog.py — уникальная функция python-вотчера)
async function runSessionExport(): Promise<void> {
  try {
    logger.info("[KB Watcher]  session export...");
    await execPromise(PYTHON_BIN, [SESSION_EXPORT_SCRIPT], {
      cwd: path.dirname(SESSION_EXPORT_SCRIPT),
      timeout: 120_000,
    });
  } catch (err) {
    logger.error("[KB Watcher]  session export FAILED:", err);
  }
}

// qmd update: tells search index about the new file
// embed script: embeds the new segments (incremental — skips existing hashes)
async function runUpdate(): Promise<void> {
  if (running) {
    logger.debug("[KB Watcher] Already running, queueing retry...");
    // re-schedule for after current run finishes
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      runUpdate().catch((err) =>
        logger.error("[KB Watcher] Retry failed:", err),
      );
    }, DEBOUNCE_MS);
    return;
  }

  const collections = [...dirtyCollections];
  dirtyCollections.clear();
  running = true;

  logger.info(`[KB Watcher] Change detected in: ${collections.join(", ")}`);

  try {
    // 0) session export (unified — replaces kb-watchdog.py)
    await runSessionExport();

    // 1) qmd update for each changed collection
    for (const name of collections) {
      const target = WATCH_TARGETS.find((t) => t.name === name);
      if (!target) continue;

      logger.info(`[KB Watcher]  qmd update -c ${name}...`);
      const before = Date.now();
      // qmd.cmd is a .cmd shim — must go through cmd.exe /c on Windows
      await execPromise("cmd.exe", ["/c", QMD_BIN, "update", "-c", name], {
        cwd: target.dir,
        timeout: 120_000,
      });
      logger.info(
        `[KB Watcher]  qmd update -c ${name} OK (${Date.now() - before}ms)`,
      );
    }

    // 2) embed new segments (incremental by default)
    logger.info("[KB Watcher]  embed new chunks...");
    const before = Date.now();
    await execPromise(PYTHON_BIN, [EMBED_SCRIPT], {
      cwd: path.dirname(EMBED_SCRIPT),
      timeout: 600_000,
    });
    logger.info(
      `[KB Watcher]  embed OK (${Date.now() - before}ms)`,
    );
  } catch (err) {
    logger.error("[KB Watcher] Update cycle error:", err);
  } finally {
    running = false;
  }
}

// ── Public API ───────────────────────────────────────────────────────

export function startKbWatcher(): void {
  if (watchers.length > 0) {
    logger.warn("[KB Watcher] Already started");
    return;
  }

  logger.info("[KB Watcher] Starting file watcher...");

  for (const target of WATCH_TARGETS) {
    try {
      if (!fs.existsSync(target.dir)) {
        logger.warn(`[KB Watcher] Directory not found, skipping: ${target.dir}`);
        continue;
      }

      const watcher = fs.watch(target.dir, { recursive: true }, (eventType, filename) => {
        if (!filename) return;

        // Normalise to string for pattern matching
        const name = typeof filename === "string" ? filename : String(filename);

        // Skip git internals, temp files, MS Office locks
        if (
          name.startsWith(".git") ||
          name.startsWith(".obsidian") ||
          name.startsWith("node_modules") ||
          name.endsWith(".tmp") ||
          name.startsWith("~$") ||
          name.endsWith(".log") ||
          name.endsWith(".exe")
        ) {
          return;
        }

        // Only care about .md files
        if (!name.endsWith(".md")) return;

        scheduleUpdate(target.name);
      });

      watchers.push(watcher);
      logger.info(`[KB Watcher] Watching (${watchers.length}/${Object.keys(WATCH_TARGETS).length}): ${target.dir}`);
    } catch (err) {
      logger.error(`[KB Watcher] Failed to watch ${target.dir}:`, err);
    }
  }

  if (watchers.length === 0) {
    logger.warn("[KB Watcher] No directories are being watched");
    return;
  }

  logger.info(
    `[KB Watcher] Started: ${watchers.length} targets, debounce ${DEBOUNCE_MS}ms`,
  );

  // Periodic session export — replaces kb-watchdog.py's 15-min timer
  if (sessionExportTimer) clearInterval(sessionExportTimer);
  sessionExportTimer = setInterval(() => {
    runSessionExport().catch((err) =>
      logger.error("[KB Watcher] Periodic session export failed:", err),
    );
  }, SESSION_EXPORT_INTERVAL_MS);
  logger.info(
    `[KB Watcher] Session export timer set: every ${SESSION_EXPORT_INTERVAL_MS / 60_000} min`,
  );
}

export function stopKbWatcher(): void {
  for (const w of watchers) {
    try {
      w.close();
    } catch {
      // ignore close errors
    }
  }
  watchers = [];

  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (sessionExportTimer) {
    clearInterval(sessionExportTimer);
    sessionExportTimer = null;
  }

  dirtyCollections.clear();
  running = false;
  logger.info("[KB Watcher] Stopped");
}
