# ADR: Механизм восстановления после Rate Limit

**Дата:** 2026-07-17
**Статус:** Реализовано (+ 2026-08-03: команда продолжения вместо пересылки промпта)

## Контекст

OpenCode API (через провайдеров вроде Anthropic, OpenAI) возвращает 429 Rate Limit. Бот молча ретраил запросы — пользователь видел, что бот завис, но не понимал причины.

## Решение

Два компонента:

### 1. Детекция и уведомление о free limit

В `event-subscription-service.ts` при SSE-событии с ошибкой проверяется текст:

```typescript
const isFreeLimitError = /free usage|limit exceeded|subscribe to go/i.test(message);
```

При совпадении отправляется локализованное сообщение `t("bot.free_limit_exceeded")` со ссылкой на https://opencode.ai/go.

### 2. Rate Limit Recovery (автоматическое восстановление)

В `rate-limit-recovery.ts`:

1. **Детекция:** `isRateLimitError()` проверяет статус 429 в любом месте ошибки.
2. **NEWNYM:** отправка SIGNAL NEWNYM через Tor control.
3. **Restart сервера:** убить старый процесс OpenCode, spawn нового.
4. **Health check:** ждём до 10 секунд готовности нового сервера.
5. **notifyReady:** после успешного рестарта.
6. **Уведомление пользователя:** о каждом шаге (начало, ошибка, успех).

Вызывается из `prompt.ts` при ошибке `session.promptAsync`.

```typescript
// prompt.ts
if (isRateLimitError(error)) {
  void handleRateLimitRecovery(bot, ctx.chat!.id);
}
```

## i18n

Добавлены ключи `bot.free_limit_exceeded` и `rate_limit.*` во все 7 локалей.

## Обновление 2026-08-03: команда продолжения после recovery

Раньше после смены IP и рестарта сервера бот **заново отправлял исходный пользовательский промпт**
(`getLastPromptText()` → `resendPromptAfterRecovery(promptText)`).

Теперь (решение пользователя от 2026-08-03): исходный промпт **не пересылается** — в переиспользуемую
сессию (контекст сохранён, т.к. abort не удаляет историю) отправляется только системная команда
`t("rate_limit.continue")` = «Продолжи на том, на чем остановился».

Изменения:
- `scheduleAutoRecovery()` — всегда вызывает `resendPromptAfterRecovery()` без параметра.
- `resendPromptAfterRecovery()` — без аргумента, текст = `t("rate_limit.continue")`.
- Новый i18n-ключ `rate_limit.continue` во всех 7 локалях.
- Импорты `getLastPromptText`/`clearLastPromptText` из сервиса удалены (больше не используются;
  экспорты в `prompt.ts` оставлены).
- Детекция лимита не менялась — `/free usage|limit exceeded|subscribe to go/i` (точь-в-точь как в плагине).

## Связанные факты

- [[opencode-telegram-bot/Facts/free-limit-detection]]

## Связанные файлы

- `src/bot/services/event-subscription-service.ts` (детекция free limit)
- `src/bot/handlers/rate-limit-recovery.ts` (автовосстановление)
- `src/bot/handlers/prompt.ts` (вызов recovery)
- `src/i18n/*.ts` (локализация)
