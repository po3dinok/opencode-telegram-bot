/**
 * Centralized error-pattern detection for OpenCode API error messages.
 *
 * Single source of truth so a provider message-format change needs editing
 * in only one place (event-subscription-service, rate-limit-recovery, etc.).
 */

/** "Free usage exceeded, subscribe to Go" and variants (IP/account free-tier limit). */
export const FREE_USAGE_PATTERN = /free usage|limit exceeded|subscribe to go/i;

/** Model-level limits: rate limits, quotas, context length, token limits, busy models. */
export const MODEL_LIMIT_PATTERN =
  /\b(rate\s*limit|rate_limit|too many requests|quota\s*(exceeded|reached)|insufficient_quota|context_length|context length exceeded|max_tokens|token limit|model (overloaded|unavailable|not found|busy)|insufficient.*quota)\b/i;

export function isFreeUsageError(message: string): boolean {
  return FREE_USAGE_PATTERN.test(message);
}

export function isModelLimitError(message: string): boolean {
  return MODEL_LIMIT_PATTERN.test(message);
}

/**
 * Detect if an error from OpenCode API is a provider rate limit (429).
 * Extracted from rate-limit-recovery.ts so all callers share one implementation.
 */
export function isRateLimitError(error: unknown): boolean {
  if (!error) return false;

  // Check for numeric status 429 in various locations
  if (typeof error === "object" && error !== null) {
    const err = error as Record<string, unknown>;
    if (err.status === 429 || err.statusCode === 429) return true;
    if (
      err.error &&
      typeof err.error === "object" &&
      ((err.error as Record<string, unknown>).status === 429 ||
        (err.error as Record<string, unknown>).statusCode === 429)
    )
      return true;
  }

  // Extract message string from various error shapes
  let message = "";
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "object" && error !== null) {
    const err = error as Record<string, unknown>;
    message = (err.message as string) || (err.error as string) || "";
    if (typeof message !== "string") {
      try {
        message = JSON.stringify(error);
      } catch {
        message = String(error);
      }
    }
  } else if (typeof error === "string") {
    message = error;
  }

  const normalized = message.toLowerCase();
  return (
    normalized.includes("429") ||
    normalized.includes("rate limit") ||
    normalized.includes("rate_limit") ||
    normalized.includes("too many requests") ||
    normalized.includes("quota exceeded") ||
    normalized.includes("requests limit") ||
    normalized.includes("retry after") ||
    normalized.includes("free usage") ||
    normalized.includes("subscribe to go")
  );
}
