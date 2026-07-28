# Telegram API Rate Limit & Network Retry

## Где находится

`src/utils/telegram-rate-limit-retry.ts`

## Назначение

Unit-функции для retry запросов к Telegram Bot API с обработкой как HTTP 429 (rate limit), так и transient network errors (DNS failure, connection reset, socket timeout).

## Ключевые функции

### `withTelegramRateLimitRetry(operation, options?)`

Обёртка для любого Telegram API вызова. Поведение:

1. **HTTP 429 (Rate Limit):** использует `retry_after` из ответа Telegram. Если заголовка нет — fallback delay.
2. **Transient network errors:** exponential backoff 1s → 15s с jitter (50-100%).
3. **Другие ошибки:** пробрасываются наверх без retry.
4. **Лимит:** `maxRetries` (по умолч. 3).

### `isTransientNetworkError(error)`

Детектит временные сетевые ошибки по сообщению:

- `ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `ETIMEDOUT`
- `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `EPIPE`
- `socket hang up`, `socket closed`, `socket timeout`
- `fetch failed`, `request body stream error`
- `connection refused/reset/closed/destroyed`
- `name not resolved`, `getaddrinfo`
- `proxy` / `tunnel connection failed`
- grammY pattern: `Network request for '...' failed!`

### `isTelegramRateLimitError(error)`

Проверяет статус 429 через `error.status`, `error.error_code`, или текст сообщения.

## Параметры retry

- `NETWORK_RETRY_BASE_MS = 1000`
- `NETWORK_RETRY_MAX_MS = 15_000`
- Backoff: `min(BASE * 2^attempt, MAX) + jitter(50-100%)`

## Где используется

1. **`src/bot/index.ts`** — обёртка вокруг `bot.api.config.use()`. Все Telegram API методы (sendMessage, editMessageText, sendDocument и т.д.) автоматически ретраятся с `maxRetries: 5`.
2. **`src/app/managers/summary-aggregation-manager.ts`** — sendChatAction (печатает/загружает) с 30s cooldown после ошибки.

## Почему это важно

- Без ретрая сетевых ошибок при обрыве прокси (Tor/3proxy) бот терял сообщения — пользователь писал, но ответа не было.
- sendChatAction продолжал долбить мёртвый прокси каждые 4 секунды, усугубляя нагрузку.
- 30s cooldown на sendChatAction предотвращает спам на мёртвый прокси.

## Связанные ошибки

- [[opencode-telegram-bot/ErrorLog#2026-07-17 — [code] Telegram API сетевые ошибки не ретраились — потеря сообщений при обрыве прокси]]

## Связанные файлы

- `src/utils/telegram-rate-limit-retry.ts`
- `src/bot/index.ts`
- `src/app/managers/summary-aggregation-manager.ts`
