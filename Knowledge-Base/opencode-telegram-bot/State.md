# Состояние проекта: opencode-telegram-bot

**Дата:** 2026-08-15
**В работе:** исправление двойного запуска Telegram long polling внедрено и подтверждено на live runtime.

## Текущая архитектура запуска

- Единственная точка запуска Windows-стека — `start-stack.bat`.
- Startup VBS, watchdog, ручной launcher и compatibility wrappers PM2/NSSM сходятся в `start-stack.bat`; независимого PM2/NSSM resurrection path нет.
- Общий lock расположен в `%APPDATA%\opencode-telegram-bot\run\bot-instance.lock` и не зависит от CWD, runtime mode или `OPENCODE_TELEGRAM_HOME`.
- Новый lock — атомарно создаваемый каталог с UUID owner-файлом. Release удаляет только owner-файл текущего процесса; stale reclaim выполняется через rename/revalidate.
- Старые repo-root locks и предыдущий canonical file-lock мигрируются безопасно.
- Telegram `409 Conflict` означает duplicate-instance incident: бот завершает старт с exit code 7, а не ретраит polling.

## Проверка

- `npm run build` — PASS.
- Focused lock/bootstrap/path tests — 19 PASS.
- Полный `npm test` — 148 файлов / 1406 тестов / 0 failed.
- Изменённые TypeScript-файлы: ESLint PASS; PowerShell parser PASS; batch CRLF/routing PASS.
- После контролируемого cutover live owner — PID 24424; lock является каталогом с одним UUID owner-файлом.
- Duplicate `node dist/index.js` завершился code 7; owner PID 24424 остался жив, точный poller count = 1.

## Статус

- Duplicate-start defect resolved and live-verified.
- Незакоммиченные несвязанные изменения рабочего дерева сохранены; коммит не создавался.
