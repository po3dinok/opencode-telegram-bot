# Состояние проекта: opencode-telegram-bot

**Дата:** 2026-07-27

## Основные изменения

### Сессия текущая
- **Subagent система упрощена:** удалена ◀/▶ навигация и 👁 focus/open механизм. В pinned message только краткая строка счёта сабагентов. Детали — через 📋 Logs кнопку.
  - Удалены: `subagent-focus-manager.ts`, `subagent-nav-menu.ts`, `subagent-navigation-callback-handler.ts`
  - Добавлен: `subagent-logs-callback-handler.ts`
  - Parent session всегда текущая — переключение сессии при просмотре сабагентов убрано
  - Subagent cards больше не рендерятся в чате через `toolCallStreamer`
  - Вся существующая система трекинга (`summaryAggregator`, `pinnedMessageManager.updateSubagentStats`, `lastSubagentStatuses`, crash recovery, notification messages) сохранена
- **Subagent Notifications:** единая система уведомлений о запущенных/завершённых/ошибшихся сабагентах
  - i18n: `pinned.line.agents`, `subagent.notification.completed`, `subagent.notification.error`, `subagent.logs.empty`, `subagent.logs.error` во всех 7 локалях
- **Prompt Queue Manager:** создан `prompt-queue-manager.ts` — FIFO очередь per chatId, `enqueue()`/`dequeue()`/`processNext()`; встроен в `processUserPrompt()` (queues if session busy) + `session.idle` drain в `event-subscription-service.ts`
- **Model Limit Detection:** детекция rate limit / quota / context_length / model overloaded ошибок в `session.error` и `session.status (retry)` хендлерах — показывает `t("bot.model_limit_error")` вместо generic сообщения (починена проблема «повторяю запрос» вместо уведомления о лимите)
- **Free Limit Detection:** детекция `free usage` / `limit exceeded` — показывает `t("bot.free_limit_exceeded")`
- **`/id` рефакторинг:** вместо `netstat | Stop-Process` + `cmd /c start /min opencode serve` теперь используются `findServerPid()` / `killServerProcess()` / `resolveLocalOpencodeTarget()` / `startLocalOpencodeServer()` + `opencodeReadyLifecycle.notifyUnavailable()`/`notifyReady()` — надёжный restart в один шаг
- **i18n:** добавлены ключи `bot.model_limit_error`, `bot.free_limit_exceeded`, `bot.prompt_queued`, `bot.session_busy`, `pinned.line.agents`, `subagent.notification.completed`, `subagent.notification.error` во всех 7 локалях
- **`date_time` entity:** добавлен маппинг в render-файлах (block-renderer, chunker, inline-renderer)

### Предыдущие сессии
- **Прокси в spawn:** `startLocalOpencodeServer()` передаёт `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` при запуске
- **ReadyLifecycle фикс:** добавлен `notifyUnavailable()` перед рестартом в `/id`
- **`[Source: Telegram]` prefix:** promptText регистрируется с префиксом — OpenCode не показывает "external user input notification"
- **Блокирующий health check удалён:** `start-opencode.bat` больше не ждёт OC сервер — бот стартует сразу с graceful degradation
- **saveLocalCopy() + early download:** файлы сохраняются в `_incoming/` до проверки capability (photo-handler, document-handler)
- **Proxy resilience:** `withTelegramRateLimitRetry()` ретраит не только 429, но и сетевые ошибки (DNS, connection reset, socket timeout) с exponential backoff (1–15с) + jitter; 30s cooldown на `sendChatAction` после ошибки
- **409 retry + PM2 backoff:** retry при 409 Conflict на `bot.start()` + настроен backoff в PM2 ecosystem.config.cjs

## Известные проблемы

- `taskkill /f /im node.exe` убивает все node процессы (агрессивно, но работает)
- Бот не сохраняет контекст сессии после полного рестарта
- OpenCode лимиты (free) могут блокировать работу — пользователь теперь уведомляется
- При обрыве прокси бот может временно терять связь с Telegram API — ретраи с backoff должны восстановить
- Pre-existing test failures (prompt, command-router, worktree-service, settings-store)

## Следующие шаги

- Задокументировать все ошибки сессии ✅
- Проверить работу model limit детекции на ретраях
- Проверить `/id` restart в один шаг
- Проверить restart bot батник ✅ (2026-07-28 — успешно)
