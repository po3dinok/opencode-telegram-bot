import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function getDefaultTestHome(): string {
  const workerId = process.env.VITEST_WORKER_ID || "0";
  const preferredPath = path.join(process.cwd(), ".tmp", "test-home", `${process.pid}-${workerId}`);

  try {
    fs.mkdirSync(preferredPath, { recursive: true });
    return preferredPath;
  } catch {
    const fallbackPath = path.join(
      os.tmpdir(),
      "opencode-telegram-bot",
      "test-home",
      `${process.pid}-${workerId}`,
    );
    fs.mkdirSync(fallbackPath, { recursive: true });
    return fallbackPath;
  }
}

const TEST_ENV_DEFAULTS: Record<string, string> = {
  TELEGRAM_BOT_TOKEN: "test-telegram-token",
  TELEGRAM_ALLOWED_USER_ID: "123456789",
  OPENCODE_API_URL: "http://localhost:4096",
  OPENCODE_MODEL_PROVIDER: "test-provider",
  OPENCODE_MODEL_ID: "test-model",
  LOG_LEVEL: "error",
  LOG_RETENTION: "10",
  OPENCODE_TELEGRAM_HOME: getDefaultTestHome(),
  // Tests assert against the default (English) locale. Without this, a
  // BOT_LOCALE=ru in the project .env leaks into tests via dotenv at
  // src/config.ts import time.
  BOT_LOCALE: "en",
  // TELEGRAM_PROXY_URL and TELEGRAM_API_ROOT are alternative connectivity
  // modes (src/config.ts throws when both are set). Tests exercise
  // TELEGRAM_API_ROOT, so pin the proxy to an empty value before dotenv
  // loads the project .env (dotenv without override won't clobber it).
  TELEGRAM_PROXY_URL: "",
  // A TELEGRAM_CHANNEL=true in the project .env prepends the live-channel
  // "[Source: Telegram]" prefix to prompt text (src/bot/handlers/prompt.ts).
  // Tests assert on the raw prompt text, so keep the channel flag off.
  TELEGRAM_CHANNEL: "",
};

export function ensureTestEnvironment(): void {
  for (const [key, value] of Object.entries(TEST_ENV_DEFAULTS)) {
    // Overwrite unconditionally: the parent process (e.g. the opencode CLI)
    // may already have loaded the production .env into process.env
    // (TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL=true, ...), so a guard like
    // `if (!process.env[key])` would keep leaking production values into
    // tests. The test environment must be fully deterministic.
    process.env[key] = value;
  }
}
