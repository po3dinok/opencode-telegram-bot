# ADR: Подавление External User Input Notification

**Дата:** 2026-07-17
**Статус:** Реализовано

## Контекст

При каждом промпте от бота OpenCode показывал уведомление "External user input received from Telegram". Это шумное сообщение:
- Засоряло лог сессии
- Сбивало контекст в TUI
- Было информационно бесполезно (пользователь и так знает, что пишет из Telegram)

## Решение

Два уровня подавления:

### Уровень 1: [Source: Telegram] prefix

При отправке промпта в OpenCode SDK к тексту добавляется префикс `[Source: Telegram]\n\n`.

```typescript
// src/bot/handlers/prompt.ts
const telegramPrefix = config.bot.telegramChannel ? "[Source: Telegram]\n\n" : "";
```

OpenCode SDK понимает, что `[Source: Telegram]` — это "свой" источник (канал ввода), а не external input.

### Уровень 2: ExternalUserInputSuppressionManager

SSE-уровень: при получении события external user input от OpenCode, проверяем, не отправили ли мы сами этот текст.

```typescript
// src/app/managers/external-input-suppression-manager.ts
register(sessionId, text)    // запоминаем текст промпта
consume(sessionId, text)     // проверяем и подавляем
// TTL: 60 секунд
```

Используется в `deliverExternalUserInputNotification()`.

## Плюсы

- Двойная гарантия подавления (prefix + SSE)
- Прозрачно для пользователя — уведомления просто нет
- Не требует изменения OpenCode SDK

## Минусы

- Зависит от `config.bot.telegramChannel` — если false, prefix не добавляется
- Дублирование логики (prefix + suppression manager)

## Связанные факты

- [[opencode-telegram-bot/Facts/source-telegram-prefix]]

## Связанные файлы

- `src/bot/handlers/prompt.ts`
- `src/app/managers/external-input-suppression-manager.ts`
- `src/bot/messages/external-user-input-notification.ts`
- `src/config.ts`
