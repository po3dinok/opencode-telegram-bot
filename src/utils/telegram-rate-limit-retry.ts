// ── Global rate-limit cooldown ──────────────────────────────────────
// Once a 429 with retry_after is received, all Telegram API calls
// should respect it and not attempt anything until the cooldown expires.
// This prevents the bot from hammering the API and extending the ban.

let globalCooldownUntil = 0; // ms timestamp — 0 means no cooldown

/**
 * Returns true if a global rate-limit cooldown is currently active.
 * All Telegram API calls should be skipped when this returns true.
 */
export function isTelegramRateLimited(): boolean {
  return Date.now() < globalCooldownUntil;
}

/**
 * Returns the remaining cooldown in ms (0 if no cooldown active).
 */
export function getTelegramRateLimitCooldownMs(): number {
  const remaining = globalCooldownUntil - Date.now();
  return remaining > 0 ? remaining : 0;
}

/**
 * Set a global rate-limit cooldown. All Telegram API calls will be
 * considered rate-limited for `retryAfterMs` milliseconds.
 * If a longer cooldown is already active, the longer one wins.
 */
export function setTelegramRateLimitCooldown(retryAfterMs: number): void {
  const newUntil = Date.now() + retryAfterMs;
  if (newUntil > globalCooldownUntil) {
    globalCooldownUntil = newUntil;
  }
}

/**
 * Clear the global rate-limit cooldown manually (e.g. after reconnect).
 */
export function clearTelegramRateLimitCooldown(): void {
  globalCooldownUntil = 0;
}

interface RetryAttemptInfo {
  attempt: number;
  retryAfterMs: number;
  error: unknown;
}

interface TelegramRateLimitRetryOptions {
  maxRetries?: number;
  fallbackDelayMs?: number;
  onRetry?: (info: RetryAttemptInfo) => void;
}

function getErrorMessage(error: unknown): string {
  const parts: string[] = [];

  if (error instanceof Error) {
    parts.push(error.message);

    // Include cause chain if available
    if (error.cause instanceof Error) {
      parts.push(`cause: ${error.cause.message}`);
    }
  }

  if (typeof error === "object" && error !== null) {
    const description = Reflect.get(error, "description");
    if (typeof description === "string") {
      parts.push(description);
    }

    const message = Reflect.get(error, "message");
    if (typeof message === "string" && !(error instanceof Error)) {
      parts.push(message);
    }
  }

  if (typeof error === "string") {
    parts.push(error);
  }

  return parts.join("\n");
}

/**
 * Returns true if the error looks like a transient network-level failure
 * (proxy drop, DNS failure, connection reset, socket timeout, etc.)
 * that may succeed on retry once connectivity is restored.
 */
export function isTransientNetworkError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();

  // grammY/Telegram-specific network failure pattern:
  //   HttpError: Network request for 'sendChatAction' failed! (error)
  if (/network request for/i.test(message) && /failed/i.test(message)) {
    return true;
  }

  // Common Node.js system error codes
  const nodeErrorPatterns = [
    "econnrefused",
    "econnreset",
    "enotfound",
    "etimedout",
    "eai_again",
    "ehostunreach",
    "enetunreach",
    "epipe",
    "socket hang up",
    "socket closed",
    "socket timeout",
    "fetch failed",
    "request body stream error",
    "connection refused",
    "connection reset",
    "connection closed",
    "connection destroyed",
    "name not resolved",
    "getaddrinfo",
    "read econnreset",
    "write econnreset",
    "proxy",
    "tunnel connection failed",
  ];

  return nodeErrorPatterns.some((pattern) => message.includes(pattern));
}

/** Add jitter to a delay so concurrent retries don't thundering-herd. */
function withJitter(delayMs: number): number {
  return delayMs * (0.5 + Math.random() * 0.5);
}

function getRetryAfterSecondsFromError(error: unknown): number | null {
  if (typeof error === "object" && error !== null) {
    const parameters = Reflect.get(error, "parameters");
    if (typeof parameters === "object" && parameters !== null) {
      const retryAfter = Reflect.get(parameters, "retry_after");
      if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
        return retryAfter;
      }
    }
  }

  const message = getErrorMessage(error);
  const retryMatch = message.match(/retry after\s+(\d+)/i);
  if (!retryMatch) {
    return null;
  }

  const parsedSeconds = Number.parseInt(retryMatch[1], 10);
  if (!Number.isFinite(parsedSeconds) || parsedSeconds <= 0) {
    return null;
  }

  return parsedSeconds;
}

function isTelegramRateLimitError(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    const status = Reflect.get(error, "status");
    if (typeof status === "number" && status === 429) {
      return true;
    }

    const errorCode = Reflect.get(error, "error_code");
    if (typeof errorCode === "number" && errorCode === 429) {
      return true;
    }
  }

  const message = getErrorMessage(error).toLowerCase();
  return /\b429\b/.test(message) || message.includes("too many requests");
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function getTelegramRetryAfterMs(
  error: unknown,
  fallbackDelayMs: number = 1000,
): number | null {
  if (!isTelegramRateLimitError(error)) {
    return null;
  }

  const retryAfterSeconds = getRetryAfterSecondsFromError(error);
  if (retryAfterSeconds !== null) {
    return retryAfterSeconds * 1000;
  }

  return Math.max(1, Math.floor(fallbackDelayMs));
}

const NETWORK_RETRY_BASE_MS = 1000;
const NETWORK_RETRY_MAX_MS = 15_000;

function getRetryDelayMs(
  error: unknown,
  fallbackDelayMs: number,
): { delayMs: number; isNetwork: boolean } | null {
  // Priority 1: Telegram rate-limit (HTTP 429) — use the server's retry_after
  if (isTelegramRateLimitError(error)) {
    const retryAfterSeconds = getRetryAfterSecondsFromError(error);
    if (retryAfterSeconds !== null) {
      return { delayMs: retryAfterSeconds * 1000, isNetwork: false };
    }
    // No retry_after header but still a 429 — use fallback
    return { delayMs: Math.max(1, Math.floor(fallbackDelayMs)), isNetwork: false };
  }

  // Priority 2: Transient network error — use exponential backoff
  if (isTransientNetworkError(error)) {
    return { delayMs: NETWORK_RETRY_BASE_MS, isNetwork: true };
  }

  // Not retryable
  return null;
}

export async function withTelegramRateLimitRetry<T>(
  operation: () => Promise<T>,
  options?: TelegramRateLimitRetryOptions,
): Promise<T> {
  const maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? 3));
  const fallbackDelayMs = options?.fallbackDelayMs ?? 1000;

  let attempt = 0;
  while (true) {
    try {
      // Before each attempt (including the first), check the global cooldown.
      // If we're rate-limited, skip immediately instead of wasting a call.
      const cooldownMs = getTelegramRateLimitCooldownMs();
      if (cooldownMs > 0) {
        if (attempt >= maxRetries) {
          throw new Error(
            `Telegram API is rate-limited (cooldown ${cooldownMs}ms remaining), max retries reached`,
          );
        }
        attempt += 1;
        options?.onRetry?.({
          attempt,
          retryAfterMs: cooldownMs,
          error: new Error(`Global cooldown active: ${cooldownMs}ms remaining`),
        });
        await wait(cooldownMs);
        continue;
      }

      return await operation();
    } catch (error) {
      const info = getRetryDelayMs(error, fallbackDelayMs);
      if (info === null || attempt >= maxRetries) {
        // If this was a rate-limit error, propagate the cooldown globally
        // so other concurrent operations also back off.
        const retryAfterMs = getTelegramRetryAfterMs(error, fallbackDelayMs);
        if (retryAfterMs !== null) {
          setTelegramRateLimitCooldown(retryAfterMs);
        }
        throw error;
      }

      attempt += 1;

      // Network errors get exponential backoff; rate limits use server-provided delay
      let delayMs: number;
      if (info.isNetwork) {
        const clamped = Math.min(
          NETWORK_RETRY_BASE_MS * Math.pow(2, attempt),
          NETWORK_RETRY_MAX_MS,
        );
        delayMs = withJitter(clamped);
      } else {
        delayMs = info.delayMs;
      }

      // Set global cooldown on rate-limit errors so other concurrent calls
      // don't keep hammering the API and extending the ban.
      if (!info.isNetwork) {
        setTelegramRateLimitCooldown(delayMs);
      }

      options?.onRetry?.({
        attempt,
        retryAfterMs: delayMs,
        error,
      });

      await wait(delayMs);
    }
  }
}
