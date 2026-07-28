# ADR: ReadyLifecycle Guard — notifyUnavailable() перед рестартом

**Дата:** 2026-07-17
**Статус:** Реализовано

## Контекст

`OpencodeReadyLifecycle` управляет флагом `ready`, который определяет, может ли бот принимать запросы. После рестарта сервера (через `/id` или auto-restart) бот переставал отвечать — сообщения уходили в OpenCode, но ответы не приходили.

## Проблема

`notifyReady()` в `ready-lifecycle.ts` имеет guard:

```typescript
if (this.ready) {
  // Игнорирует повторный вызов
  return false;
}
```

При старте бота: `ready = true` (первый `notifyReady` сработал). После `/id` сервер перезапускался, SSE подписка умирала. Новый `notifyReady()` игнорировался — хендлеры (SSE подписка, восстановление сессий) не запускались.

## Решение

**Любая операция, перезапускающая сервер, должна вызывать `notifyUnavailable()` перед началом рестарта.**

```typescript
// id-command.ts
opencodeReadyLifecycle.notifyUnavailable("id_restart"); // ready = false
// ... рестарт сервера ...
// после рестарта notifyReady() срабатывает, SSE пересоздаётся
```

## Правило

При код-ревью всех команд, рестартящих сервер, проверять:
1. Есть ли `notifyUnavailable()` перед рестартом?
2. Есть ли корректный вызов при старте?

## Механизм

- `notifyReady(reason)` — ставит `ready = true`, вызывает onReady-хендлеры (SSE, восстановление сессий)
- `notifyUnavailable(reason)` — ставит `ready = false`
- `onReady(handler)` — регистрация хендлера (выполняется при каждом notifyReady)

## Связанные факты

- [[opencode-telegram-bot/Facts/ready-lifecycle-flow]]
- [[opencode-telegram-bot/ErrorLog#2026-07-17 — [logic] notifyReady() игнорирует повторный вызов после рестарта сервера]]

## Связанные файлы

- `src/opencode/ready-lifecycle.ts`
- `src/bot/commands/id-command.ts`
- `src/opencode/auto-restart.ts`
