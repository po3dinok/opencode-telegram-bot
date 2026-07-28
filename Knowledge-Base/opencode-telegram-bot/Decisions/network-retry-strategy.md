# ADR: Proxy Resilience — Retry сетевых ошибок

**Дата:** 2026-07-17
**Статус:** Реализовано

## Контекст

Бот работает через прокси (Tor + 3proxy). Прокси периодически падает (DNS failure, connection reset, socket timeout). Telegram Bot API запросы падали без retry — бот терял сообщения.

## Проблема

`withTelegramRateLimitRetry()` ретраил только HTTP 429 (rate limit). Сетевые ошибки на уровне TCP/TLS не обрабатывались — исключения пролетали насквозь. sendChatAction продолжал долбить мёртвый прокси каждые 4 секунды.

## Решение

**Три компонента:**

### 1. `isTransientNetworkError()` — детекция сетевых ошибок

Проверяет текст ошибки на паттерны:
- Node.js system codes: ECONNREFUSED, ECONNRESET, ENOTFOUND, ETIMEDOUT, EPIPE и т.д.
- Socket: socket hang up, socket closed, socket timeout
- grammY: "Network request for 'X' failed!"
- Прокси: proxy, tunnel connection failed

### 2. `withTelegramRateLimitRetry()` — расширенный retry

```typescript
if (isRateLimit(error)) → retry_after из ответа Telegram
if (isNetworkError(error)) → exponential backoff 1s→15s + jitter
else → пробросить без retry
```

### 3. 30s cooldown на sendChatAction

После любой ошибки sendChatAction не вызывается 30 секунд, чтобы не долбить мёртвый прокси.

## Альтернативы

- **Не ретраить** — потеря сообщений при каждом обрыве прокси
- **Ретраить всё** — бесконечный retry на 403/400 бесполезен
- **Выбранный подход:** ретраить только 429 и transient network errors

## Реализация

```typescript
// src/utils/telegram-rate-limit-retry.ts
const NETWORK_RETRY_BASE_MS = 1000;
const NETWORK_RETRY_MAX_MS = 15_000;

// Exponential backoff с jitter
delayMs = Math.min(BASE * 2^attempt, MAX) * (0.5 + Math.random() * 0.5);
```

Используется в `bot.api.config.use()` (все API методы) и в `sendChatAction`.

## Связанные факты

- [[opencode-telegram-bot/Facts/telegram-rate-limit-retry]]
- [[opencode-telegram-bot/Facts/proxy-env-requirements]]
- [[opencode-telegram-bot/ErrorLog#2026-07-17 — [code] Telegram API сетевые ошибки не ретраились — потеря сообщений при обрыве прокси]]

## Связанные файлы

- `src/utils/telegram-rate-limit-retry.ts`
- `src/bot/index.ts`
- `src/app/managers/summary-aggregation-manager.ts`
