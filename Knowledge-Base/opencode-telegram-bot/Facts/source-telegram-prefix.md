# [Source: Telegram] Prefix — подавление external user input

## Где находится

`src/bot/handlers/prompt.ts` — строка 245-246:

```typescript
const telegramPrefix = config.bot.telegramChannel ? "[Source: Telegram]\n\n" : "";
const promptText = text.trim().length > 0 ? telegramPrefix + text : "";
```

## Зачем

OpenCode показывал "external user input notification" при каждом промпте от бота. Это шумное уведомление мешало и сбивало контекст — в TUI появлялось лишнее сообщение "External user input received from Telegram".

## Как работает

1. При отправке промпта в OpenCode к тексту добавляется префикс `[Source: Telegram]\n\n`.
2. OpenCode SDK видит `[Source: Telegram]` и понимает, что это "свой" источник — не показывает уведомление.
3. Префикс включается только при `config.bot.telegramChannel === true`.

## Дополнительно: ExternalUserInputSuppressionManager

Этот механизм дублируется на уровне SSE событий. Когда бот отправляет промпт:

1. `externalUserInputSuppressionManager.register(sessionId, promptText)` — сохраняет текст промпта.
2. Когда приходит SSE-событие с external user input с таким же текстом — `consume()` возвращает true, уведомление подавляется.
3. TTL записи: 60 секунд.

**Где:** `src/app/managers/external-input-suppression-manager.ts`

## Связанные файлы

- `src/bot/handlers/prompt.ts` (добавление префикса)
- `src/app/managers/external-input-suppression-manager.ts` (подавление через SSE)
- `src/config.ts` (флаг `config.bot.telegramChannel`)
