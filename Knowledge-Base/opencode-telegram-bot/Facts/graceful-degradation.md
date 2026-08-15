# Graceful Degradation: бот стартует без готового OpenCode сервера

## Проблема

`start-opencode.bat` делал 30-кратный health check retry (`curl http://localhost:4096/api/health`) перед запуском бота. Если OpenCode сервер не отвечал (пароль не совпадал, сервер ещё грузился), бот не стартовал вовсе — висел в цикле health check.

## Решение

1. **Убрать блокирующий health check из `start-opencode.bat`** — батник больше не ждёт OC сервер.
2. **Бот запускается сразу** — стартует независимо от готовности OC.
3. **OpenCodeServerReadyMonitor (auto-restart.ts)** — асинхронно подхватывает готовность сервера через health check в фоне.
4. **ReadyLifecycle (ready-lifecycle.ts)** — управляет флагом `ready`, SSE подписка создаётся когда сервер реально готов.
5. **Graceful rejection:** если пользователь отправляет промпт до готовности сервера, бот отвечает "OpenCode server is not ready, please wait" вместо падения с cryptic error.

## Механизм

```
start-stack.bat
  ├── bot-guard.ps1: не запускает второй живой экземпляр
  ├── запускает/проверяет OpenCode server
  └── запускает локальный dist/index.js
        └── atomic instance lock → ready=false → health → notifyReady() → SSE
```

## Где находится

- `src/opencode/auto-restart.ts` — `OpencodeAutoRestartService` с периодическим health check
- `src/opencode/ready-lifecycle.ts` — `OpencodeReadyLifecycle` с флагом ready
- `src/bot/handlers/prompt.ts:154` — проверка `opencodeReadyLifecycle.isReady()` перед промптом
- `start-stack.bat` — текущая единая точка запуска Windows-стека

## Связанные ошибки

- [[opencode-telegram-bot/ErrorLog#2026-07-17 — [approach] Блокирующий health check в start-opencode.bat не давал боту стартовать]]

## Связанные факты

- [[opencode-telegram-bot/Facts/bat-start-sequence]]
- [[opencode-telegram-bot/Facts/ready-lifecycle-flow]]
