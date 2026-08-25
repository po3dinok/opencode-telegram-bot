# План правок стабильности — 2026-08-05

Источник: диагностика логов 02–04.08. Ветка: `feature/ip-rotation-stability`.

## Хронология сбоев

### 03.08 (без перезагрузки ОС)
- 04:33:29 — Bot crashed (PID пустой — lock не найден/битый), restart → 8020
- 10:19:46 — Bot crashed (PID: 8020), restart → 26396
- 21:41:12 — Bot crashed (PID пустой), restart → 21900
- Event Log за 03.08: перезагрузок/выключений НЕТ (только DCOM 10016 шум, IsolatedUserMode в 04:41). Бот умирал сам, без [FATAL] в stdout-логе.

### 04.08 утро (с перезагрузкой ОС)
- 09:44:10 — Bot crashed (PID: 21900), restart → 35016
- 09:54:20 — Bot crashed (PID: 35016), restart → 39900
- **09:56:12 — Windows restart (Event 1074, RuntimeBroker.exe) — ПК перезагрузился**
- 09:57:52 — Watchdog перезапущен (PID 23320)
- **09:57:53 — ДВА бота одновременно: 24228 и 24376 (оба 06:57:53 UTC)**
  - Источник гонки: VBS Startup (при входе) И WatchdogSupervisor (Task Scheduler каждые 5 мин → watchdog.ps1 → «Bot not running on start» → start-stack.bat) запустили стек ДВАЖДЫ.
  - 24228 удалил stale lock (мёртвый PID 39900) и записал свой; 24376 lock не увидел, стартовал полностью, получил Telegram 409 Conflict (attempt 1/5) в 06:59:10, ретраил 5×15с и вышел.
  - 24228 умер к 09:59:02 (watchdog: «Bot crashed PID: 24228 not found»).
- 09:59:02 → restart → 16876 (короткоживущий, 2901 B)
- 10:00:12 → restart → 13556
- 10:05:22 → restart → 7412
- 10:25:33 — Restart FAILED (check start-opencode.log)
- 10:26:43 — Restart FAILED (ещё раз)
- 10:27:53 — restart → **16748 (текущий рабочий)**

### start-opencode.log (10:27–10:30)
- 3× подряд: «SERVER NOT READY» затем «Bot started» — health не прошёл за окно 30×2с=90с, но бот запущен безусловно (`goto :bot`).

### Ошибки текущего бота (16748, UTC)
- 07:33:11 — Error checking server status: fetch failed (сервер недоступен)
- 07:46:41 — Error creating session: fetch failed
- 08:11, 08:13 — KB Watcher: «Checking LM Studio...» (embed-сервер недоступен)
- 13:48:36 — Error creating session: fetch failed
- 14:14…19:14 — KB Watcher: LM Studio недоступен (6×)
- Heartbeat: `uptime 1785828481s` ≈ 56 лет — БАГ расчёта аптайма

## Корневые причины

1. **Гонка двойного старта после ребута (09:57:53)** — два источника запуска: VBS Startup + WatchdogSupervisor. InstanceLock имеет TOCTOU-гонку: `detectDuplicateInstance()` → `writeInstanceLock()` — между чтением и записью оба процесса проходят проверку.
2. **409 Conflict** — следствие гонки; проигравший ретраит 5×15с и выходит. Повторяющиеся 409 в течение дня — повторные запуски вторым источником.
3. **SERVER NOT READY** — start-stack.bat ждёт health максимум 90с, после ребута сервер поднимается дольше (или падает из-за осиротевшего процесса на порту 4097). Бот стартует без сервера → fetch failed.
4. **Watchdog «Bot not running on start»** — новый watchdog после ребута не знает, что VBS уже запустил стек, и запускает второй раз.
5. **Осиротевший сервер на 4097** — незакоммиченный `src/opencode/server-restart.ts` уже добавляет port-free polling и health-check (10s→30s) для серверов, управляемых ботом. Нужен коммит.
6. **Uptime-баг** — `src/bot/index.ts:91`: `Math.round(now / 1000 - process.uptime())` где `now = Date.now()` (мс) → epoch-секунды старта, а не аптайм.
7. **LM Studio недоступен** — KB Watcher спамит ERROR; embed-сервер 100.94.22.117:1234 не отвечает (в Run key: `LM Studio --run-as-service`).
8. **Два watchdog одновременно** — 02.08 16:41: PID 17320 и 24168. WatchdogSupervisor не проверяет, жив ли уже watchdog.

## Правки (по приоритету)

### P1. Убить гонку двойного старта (корень 409)
- [ ] A. `start-stack.bat`: guard на уровне BAT — перед стартом бота проверять `.bot-instance.lock` (PID жив + тот же токен → НЕ стартовать бота). Защитит и ручные запуски («Я вручную запускать могу»).
- [ ] B. `src/utils/bot-instance-lock.ts`: атомарная запись через `fs.open(path, 'wx')` — при EEXIST читать lock и проверять живость PID; закрыть TOCTOU между detect и write.
- [ ] C. `watchdog.ps1`: grace-период при старте — ждать 30–60с перед проверкой «Bot not running on start» (дать VBS-стеку подняться). Лучше: не запускать start-stack.bat, если уже есть живой node-процесс бота/сервер на 4097.
- [ ] D. `watchdog-supervisor.ps1`: single-instance guard (mutex-файл с живым PID) — не плодить второй watchdog.

### P2. Сервер: готовность и осиротевшие процессы
- [ ] E. `start-stack.bat`: увеличить окно health (60×2с=120с), стартовать бота ТОЛЬКО при healthy (не `goto :bot` безусловно); логировать понятно.
- [ ] F. Закоммитить `src/opencode/server-restart.ts` (port-free polling + SERVER_READY_TIMEOUT 30s + raw health-check).

### P3. Устойчивость бота
- [ ] G. `src/bot/index.ts:91`: аптайм = `Math.round(process.uptime())`.
- [ ] H. Логировать причины выхода: `process.on('exit')` + запись последней ошибки в crash-файл — чтобы «тихие» смерти 03.08 стали видимыми. Проверить EPIPE-guard.
- [ ] I. 409: вместо молчаливых 5×15с — писать в лог «exiting due to duplicate instance» + гарантированно удалять lock при выходе.

### P4. LM Studio / KB Watcher
- [ ] J. KB Watcher: мягкая деградация — таймаут меньше, без спама ERROR, keyword-fallback; проверить, поднят ли LM Studio (100.94.22.117:1234).

### P5. Ручные запуски
- [ ] K. Пункт A покрывает: ручной start-stack.bat при живом lock не должен поднимать второго бота. Сообщить пользователю, что «вручную запускать» безопасно только когда бот мёртв (или после guard A — тогда просто ничего не произойдёт).

## Верификация
- После правок: `npm run build` (exit 0), `npm run lint`.
- Сценарий-тест: 1) перезагрузка ПК → ровно один бот, нет 409 в логах; 2) ручной start-stack.bat при работающем боте → второй бот НЕ стартует; 3) `uptime` в heartbeat — реальные секунды/минуты.
