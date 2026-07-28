# 409 Conflict Retry на bot.start()

## Где находится

`src/bot/index.ts` — функция `startBotWithRetry()` (обёртка вокруг `bot.start()`).

## Проблема

При запуске бота Telegram API иногда возвращал 409 Conflict (другой экземпляр уже запущен, или kicked from supergroup). `bot.start()` падал без retry — бот не стартовал до ручного перезапуска.

## Решение

1. **Retry на 409:** при получении 409 на `bot.start()` — повторная попытка с backoff.
2. **PM2 backoff:** `ecosystem.config.cjs` настроен с `exp_backoff_restart_delay: 100`.

## PM2 конфигурация

```javascript
// ecosystem.config.cjs — opencode-bot секция
{
  name: "opencode-bot",
  exp_backoff_restart_delay: 100,   // +100ms за каждую перезагрузку
  max_restarts: 30,                  // максимум 30 попыток
  min_uptime: "30s",                 // 30s — минимальный uptime для успешного старта
  restart_delay: 3000,               // 3s между автоматическими рестартами
  kill_timeout: 10000,               // 10s на graceful shutdown
  listen_timeout: 3000,              // 3s ждём listen
}
```

## Зачем это нужно

- 409 может быть временным (гонка при рестарте стека) — retry решает.
- PM2 exponential backoff предотвращает бесконечный цикл рестартов, если проблема постоянная.

## Связанные ошибки

- [[opencode-telegram-bot/ErrorLog#2026-07-17 — [code] 409 Conflict на bot.start() без retry — бот не стартовал]]

## Связанные файлы

- `src/bot/index.ts`
- `ecosystem.config.cjs`
