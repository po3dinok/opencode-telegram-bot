# ErrorLog: opencode-telegram-bot

Хронологический лог ошибок и извлечённых уроков.

---

### 2026-08-15 — [process] Неатомарный CWD-lock и независимые launchers создавали второй Telegram poller

- **Pattern-Key:** `process.telegram-duplicate-launch-split-lock-domain`
- **Recurrence-Count:** 2+
- **Status:** resolved and live-verified
- **Ошибка:** Startup, watchdog, ручные и compatibility launchers могли одновременно запустить два процесса; Telegram отвечал `409 Conflict`.
- **Причина:** lock зависел от CWD/runtime home, использовал check-then-write и мог освобождаться до завершения polling. PM2/NSSM-совместимые скрипты сохраняли обходные пути; retry 409 маскировал incident.
- **Решение:** один APPDATA lock domain; atomic directory `mkdir`; UUID owner release; rename/revalidate stale reclaim; миграция старых file-lock; lease удерживается весь runtime; все Windows launchers сходятся в `start-stack.bat`; 409 завершает duplicate с code 7 без polling retry.
- **Урок:** single-instance защита должна быть атомарной, общей для всех entrypoints и жить не меньше защищаемого polling lifecycle. Launcher guard — оптимизация, in-process lock — обязательная последняя защита. Batch/cmd после редактирования нормализовать в CRLF.
- **Проверка:** cutover 22784 → 24424; canonical path стал directory-lock с одним UUID owner; duplicate probe exit 7; owner сохранился; poller count = 1.
- **Контекст:** `src/utils/bot-instance-lock*.ts`, `src/app/bootstrap/start-bot-app.ts`, `src/runtime/paths.ts`, Windows launchers.

### 2026-07-27 — [design] Избыточная навигация по сабагентам

- **Pattern-Key:** `design.subagent-nav-overengineering`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** Система навигации по сабагентам была избыточно сложной: ◀/▶ кнопки для переключения между сабагентами, 👁 focus для открытия карточки сабагента в отдельном сообщении, переключение сессии current при фокусе. Это требовало 3 отдельных файла (focus manager, nav menu, nav callback handler), усложняло event-subscription-service (5 проверок на фокус), и путало пользователя — parent session менялась при просмотре сабагента.
- **Причина:** Функциональность была спроектирована «на вырост» без реальной потребности — сабагенты обычно работают параллельно и не требуют персонального фокуса. Механизм навигации и переключения сессии был взят из аналогии с веб-интерфейсом, где это уместно, но в Telegram-интерфейсе (закреплённое сообщение + inline кнопки) это оказалось оверхедом.
- **Решение:** Удалена вся система навигации/фокуса. В pinned message только строка счёта сабагентов. Детали — через единую 📋 Logs кнопку, открывающую статический список статусов. Parent session всегда текущая.
- **Урок:** Не добавлять механизмы навигации и переключения контекста для фич, где пользователю достаточно видеть статус. Telegram inline keyboard — не веб-интерфейс, сложная навигация в нём неудобна. Начинать с минимального решения (строка + кнопка логов), расширять только при появлении реальной потребности.
- **Контекст:** `src/app/managers/subagent-focus-manager.ts` (удалён), `src/bot/menus/subagent-nav-menu.ts` (удалён), `src/bot/callbacks/subagent-navigation-callback-handler.ts` (удалён), `src/bot/callbacks/subagent-logs-callback-handler.ts` (добавлен)

### 2026-07-17 — [code] Telegram API сетевые ошибки не ретраились — потеря сообщений при обрыве прокси

- **Pattern-Key:** `net.telegram-network-error-no-retry`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** При обрыве прокси (DNS failure, connection reset, socket timeout) Telegram API запросы падали без повторной попытки. Бот терял сообщения — пользователь писал, но ответа не было. sendChatAction продолжал долбить прокси каждые 4 секунды, усугубляя нагрузку.
- **Причина:** `withTelegramRateLimitRetry()` ретраил только HTTP 429 (rate limit). Сетевые ошибки на уровне TCP/TLS не обрабатывались — исключения пролетали насквозь.
- **Решение:**
  1. Добавлена `isTransientNetworkError()` — детектит DNS-фейлы, ECONNRESET, ETIMEDOUT, EPIPE, ENOTFOUND, socket hang-up, proxy/auth errors
  2. `withTelegramRateLimitRetry()` теперь ретраит как 429, так и transient network errors с exponential backoff (1s→15s base) + jitter (50-100%)
  3. Добавлен 30s cooldown на `sendChatAction` после любой ошибки, чтобы не долбить мёртвый прокси
  4. `getErrorMessage()` включает error.cause chain для полного контекста
- **Урок:** Любая функция, работающая с внешним API через нестабильный канал (прокси/Tor/VPN), должна ретраить не только HTTP-статусы, но и сетевые исключения. Использовать `isTransientNetworkError()` для детекции.
- **Контекст:** `src/utils/telegram-rate-limit-retry.ts`, `src/app/managers/summary-aggregation-manager.ts`
- **Связано:** [[opencode-telegram-bot/Facts/proxy-env-requirements]]

### 2026-07-17 — [code] 409 Conflict на bot.start() без retry — бот не стартовал

- **Pattern-Key:** `net.bot-start-409-no-retry`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** При запуске бота Telegram API иногда возвращал 409 Conflict (kicked from the supergroup, или другой экземпляр уже запущен). bot.start() падал без retry — бот не стартовал до ручного перезапуска.
- **Причина:** grammY `bot.start()` не делает retry на 409. В коде не было обёртки с повторной попыткой.
- **Решение:**
  1. Добавлен retry c небольшим backoff при получении 409 на `bot.start()`
  2. В PM2 `ecosystem.config.cjs` настроен exponential backoff для перезапусков процесса
- **Урок:** Все точки входа во внешние API (особенно при старте приложения) должны иметь retry на временные ошибки. 409 может быть как блокирующим (другой токен), так и временным (гонка при рестарте).
- **Контекст:** `src/bot/index.ts`, `ecosystem.config.cjs`

### 2026-07-17 — [approach] Блокирующий health check в start-opencode.bat не давал боту стартовать

- **Pattern-Key:** `app.blocking-health-check-on-startup`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** `start-opencode.bat` делал 30-кратный health check retry перед запуском бота. Если OpenCode сервер не отвечал (пароль не совпадал, сервер ещё грузился), бот не стартовал вовсе — висел в цикле health check.
- **Причина:** Батник проверял `curl http://localhost:4096/api/health` до запуска бота. При несовпадении паролей health check зависал на все 30 попыток и не завершался. Бот не мог стартовать и ждать OC асинхронно.
- **Решение:** Убрать блокирующий health check из `start-opencode.bat`. Бот запускается немедленно, OpenCodeServerReadyMonitor подхватывает готовность сервера асинхронно.
- **Урок:** Блокирующие health check во внешних скриптах (bat/bash) перед стартом приложения — антипаттерн. Приложение должно уметь стартовать и ждать зависимость асинхронно, а не блокировать запуск.
- **Контекст:** `start-opencode.bat`

---

### 2026-07-17 — [logic] notifyReady() игнорирует повторный вызов после рестарта сервера

- **Pattern-Key:** `app.notifyready-ignores-rerun`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** После команды `/id` бот переставал отвечать. Пользователь писал сообщения, они уходили в OpenCode, но ответы не приходили.
- **Причина:** `ReadyLifecycle.notifyReady()` (в `src/bot/lifecycle/ready-lifecycle.ts`, строка 21) проверяет `if (this.ready === true)` и игнорирует вызов, если ready уже true. При старте бота ready = true, после `/id` сервер перезапускался, `notifyReady()` вызывался, но игнорировался — хендлеры (подписка на SSE события) не запускались, бот не видел ответов нового сервера.
- **Решение:** Добавить `opencodeReadyLifecycle.notifyUnavailable("id_restart")` перед убийством старого сервера в `id-command.ts`, чтобы сбросить `ready = false`. После рестарта `notifyReady()` срабатывает, SSE подписка пересоздаётся.
- **Урок:** Любая операция, которая перезапускает сервер, должна сначала сбросить ready-флаг через `notifyUnavailable()`. Добавить проверку в код-ревью всех команд, рестартящих сервер.
- **Контекст:** `src/bot/lifecycle/ready-lifecycle.ts:21`, `src/bot/commands/id-command.ts:127`
- **Связано:** [[opencode-telegram-bot/Facts/ready-lifecycle-flow]]

### 2026-07-17 — [approach] Tor NEWNYM в /id не менял IP

- **Pattern-Key:** `net.tor-newnym-no-ip-change`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** Команда `/id` отправляла `signal NEWNYM` в Tor control (9051), получала "OK", но внешний IP не менялся — или менялся редко. Пользователь не получал нового идентификатора.
- **Причина:** Tor control NEWNYM запрашивает новый exit node, но:
  1. Он не гарантирует смену exit node, если Tor не видит необходимости
  2. OpenCode сервер мог держать пул соединений, которые не обновлялись после NEWNYM
  3. Сам по себе NEWNYM без перезапуска процесса через Tor не меняет IP надёжно
- **Решение:** Переписать `/id` — удалить Tor NEWNYM, выполнять `start-opencode.bat` через `exec("start ...")`. Батник убивает все старые процессы (opencode, bot) и стартует новые — Tor-соединение создаётся заново при новом spawn сервера.
- **Урок:** Tor NEWNYM без перезапуска процесса не гарантирует смену exit node. Для надёжной смены IP нужно полностью перезапустить OpenCode сервер (новый процесс = новое Tor-соединение).
- **Контекст:** `src/bot/commands/id-command.ts`
- **Связано:** [[opencode-telegram-bot/Facts/tor-ip-change-mechanism]]

### 2026-07-17 — [config] Глобальный npm-бот конфликтует с локальным

- **Pattern-Key:** `app.global-npm-bot-conflict`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** После установки бота через `npm i -g @grinev/opencode-telegram-bot` на системе появлялся второй экземпляр бота. Глобальный бот висел на порт 4096, локальный OpenCode сервер — на 4097. Пользователь запускал `start-opencode.bat`, но глобальный бот продолжал стучаться в мёртвый порт 4096. Бот не отвечал.
- **Причина:** `start-opencode.bat` убивал opencode.exe, но не убивал глобально установленный npm-бот (`npx opencode-telegram-bot` или самописный процесс). Из-за этого оставался висячий процесс, который не мог соединиться с OpenCode.
- **Решение:**
  1. Убить глобального npm-бота (PID 18056)
  2. Дополнить `start-opencode.bat` — добавить убийство всех node-процессов, связанных с ботом:
     ```
     taskkill /f /fi "WINDOWTITLE eq opencode-telegram-bot*" 2>nul
     taskkill /f /im node.exe 2>nul
     ```
  3. Использовать только локальную версию бота
- **Урок (superseded 2026-08-15):** проверять конкретный owner PID через общий atomic lock. Никогда не убивать все `node.exe`; текущий `start-stack.bat` оставляет живого владельца нетронутым.
- **Контекст:** `start-opencode.bat`
- **Связано:** [[opencode-telegram-bot/Facts/bat-start-sequence]]

### 2026-07-17 — [approach] OpenCode сервер теряет HTTP_PROXY при перезапуске

- **Pattern-Key:** `net.proxy-lost-on-server-restart`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** При запуске OpenCode сервера через `startLocalOpencodeServer()` в `process.ts` сервер стартовал без прокси, хотя Tor прокси был настроен в системе. В результате запросы OpenCode шли напрямую (минуя Tor), IP не скрывался.
- **Причина:** `ChildProcess.spawn()` не наследует переменные окружения `HTTP_PROXY`/`HTTPS_PROXY`, если их явно не передать в `env`. OpenCode SDK (opencode.exe) сам не читает системные proxy-настройки.
- **Решение:** Добавить явную передачу `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` в параметр `env` при spawn OpenCode сервера в `process.ts`:
  ```typescript
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HTTP_PROXY: proxyUrl,
    HTTPS_PROXY: proxyUrl,
    NO_PROXY: "localhost,127.0.0.1",
  };
  ```
- **Урок:** Всегда явно передавать proxy-переменные окружения при spawn дочернего процесса, особенно если процесс идёт через SDK, который может не наследовать окружение.
- **Контекст:** `src/opencode/process.ts`, функция `startLocalOpencodeServer()`
- **Связано:** [[opencode-telegram-bot/Facts/proxy-env-requirements]]

### 2026-07-17 — [code] «Free usage exceeded» не показывается пользователю

- **Pattern-Key:** `app.free-limit-silent-fail`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** Когда OpenCode API возвращал "Free usage exceeded, subscribe to Go", бот молча ретраил запрос. Пользователь видел, что бот завис — сообщения уходят, ответы не приходят. Никакого уведомления в Telegram.
- **Причина:** `Aggregator` в `event-subscription-service.ts` получал SSE-событие с ошибкой, логировал его как `[WARN]` и ретраил — но не отправлял сообщение пользователю. В коде не было обработчика этой конкретной ошибки.
- **Решение:** Добавить детекцию "Free usage exceeded / subscribe to Go" в обработчик ошибок SSE в `event-subscription-service.ts`. При обнаружении — отправлять пользователю прямое сообщение через `ctx.api.sendMessage()` с локализованным текстом `t("bot.free_limit_exceeded")` и ссылкой на https://opencode.ai/go.
- **Урок:** Все известные API-ошибки, которые надолго блокируют работу, должны явно уведомлять пользователя. Silent retry без лимита попыток — антипаттерн для user-facing приложений.
- **Контекст:** `src/bot/services/event-subscription-service.ts`, `src/i18n/*.ts`
- **Связано:** [[opencode-telegram-bot/Facts/free-limit-detection]]

### 2026-07-17 — [code] Port mismatch after batch restart

- **Pattern-Key:** `app.port-mismatch-batch-restart`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** При повторном запуске `start-opencode.bat` (без полной остановки предыдущей сессии) происходил разъезд портов: бот оставался на 4096, а OpenCode сервер стартовал на 4097. Несколько батников накладывались друг на друга.
- **Причина:** Batch запускал `npm run build && npm start` — если сборка работала долго (TypeScript компиляция), то старый бот не был убит до старта нового. Возникала ситуация, когда старый бот (на 4096) продолжал висеть, а новый сервер (на 4097) запускался без бота.
- **Решение:** Убедиться, что `start-opencode.bat` убивает все старые node-процессы до запуска новых. Удалить глобального npm-бота, чтобы исключить дублирование процессов.
- **Урок (superseded 2026-08-15):** массовый `taskkill /f /im node.exe` небезопасен. Текущий launcher использует guard + in-process atomic lock и завершает только явно выбранный owner PID при контролируемом restart.
- **Контекст:** `start-opencode.bat`

### 2026-07-17 — [build] date_time entity type отсутствует в ENTITY_TYPE_PRIORITY

- **Pattern-Key:** `build.missing-entity-type-mapping`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** TypeScript компиляция (в strict mode) выдавала ошибку: entity type `date_time` не найден в маппингах `ENTITY_TYPE_PRIORITY` в render-файлах.
- **Причина:** В `@opencode-ai/sdk` появился новый тип сущности `date_time` (или он передавался от сервера). Render-файлы использовали строго типизированный маппинг, в котором не было записи для `date_time`.
- **Решение:** Добавить `date_time: 111/112` (приоритетные значения) в `ENTITY_TYPE_PRIORITY` в трёх файлах: `block-renderer.ts`, `chunker.ts`, `inline-renderer.ts`.
- **Урок:** При добавлении поддержки новых entity-типов от SDK — проверять все маппинги в render-слое. Использовать exhaustive switch/case или type guard, чтобы компилятор ловил пропущенные кейсы.
- **Контекст:** `src/bot/render/block-renderer.ts`, `src/bot/render/chunker.ts`, `src/bot/render/inline-renderer.ts`

### 2026-07-17 — [build] Prompt Queue — TypeScript strict errors

- **Pattern-Key:** `build.prompt-queue-ts-strict`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** `prompt-queue-manager.ts` вызывал множество TypeScript strict-ошибок при компиляции.
- **Причина:** Файл был добавлен ранее в рамках эксперимента с очередью запросов. Не был адаптирован под strict mode (некорректные типы, необработанные null/undefined, неправильные сигнатуры).
- **Решение:** Удалён полностью по согласованию с пользователем («очередь запросов можно не добавлять»). Удалён сам файл `prompt-queue-manager.ts`, а также импорт и использование из `prompt.ts`.
- **Урок:** Не добавлять экспериментальный код в strict-mode TypeScript проект без полной типизации. Если фича не закончена — лучше изолировать в отдельную ветку.
- **Контекст:** `src/bot/handlers/prompt-queue-manager.ts` (удалён), `src/bot/handlers/prompt.ts` (очищен)

### 2026-07-17 — [approach] Ошибочная диагностика: «Free usage exceeded» как первопричина

- **Pattern-Key:** `assumption.free-limit-vs-id-issue`
- **Recurrence-Count:** 1
- **Status:** resolved
- **Ошибка:** При диагностике проблемы «бот не отвечает» было выдвинуто предположение, что корень — в бесплатном лимите OpenCode и нужна подписка. Пользователь указал, что это не так: бот начинает работать после смены IP, проблема именно в том, что бот не переживает `/id`.
- **Причина:** В логах были строки `[WARN] Free usage exceeded` на момент проверки. Это сбило диагностику: ошибка лимита действительно была, но она была временной (связана с IP), а не блокирующей навсегда. Коренная проблема — сброс SSE подписки после рестарта — была замаскирована этой ошибкой.
- **Решение:** Продолжить диагностику после возражения пользователя — найти настоящий корень (notifyReady guard).
- **Урок:** Ошибка в логах не всегда является корневой причиной — она может быть следствием другой проблемы. Всегда проверять, не маскирует ли одна ошибка другую. Слушать пользователя — он знает поведение системы лучше.
- **Контекст:** Логи бота, `event-subscription-service.ts`, `ready-lifecycle.ts`
