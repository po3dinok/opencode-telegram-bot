# Atomic Instance Lock + 409 Conflict Protection

## Инвариант

Для одного Windows-пользователя может работать только один Telegram long-polling процесс. Все source/installed/daemon пути используют один lock:

`%APPDATA%\opencode-telegram-bot\run\bot-instance.lock`

Путь не зависит от CWD, runtime mode и `OPENCODE_TELEGRAM_HOME`.

## Протокол

1. `acquireInstanceLock()` атомарно создаёт каталог lock через `mkdir`.
2. Внутри создаётся UUID owner-файл с PID и timestamp.
3. Lock удерживается от начала `startBotApp()` до полного завершения polling/runtime.
4. Release удаляет только UUID-файл владельца и затем пустой каталог; старый владелец не может удалить replacement.
5. Мёртвый owner reclaim-ится через rename/revalidate. Неясное или свежее malformed-состояние блокирует старт fail-closed.
6. Repo-root file-lock и предыдущий canonical file-lock распознаются и мигрируются после завершения их владельца.

## 409

Telegram `409 Conflict` при `bot.start()` — подтверждение второго poller, а не временная сеть. Процесс выставляет exit code 7 и освобождает свой lease; retry polling не выполняется.

## Файлы

- `src/utils/bot-instance-lock.ts`
- `src/utils/bot-instance-lock-storage.ts`
- `src/utils/bot-instance-lock-migration.ts`
- `src/utils/telegram-conflict-error.ts`
- `src/runtime/paths.ts`
- `src/app/bootstrap/start-bot-app.ts`
- `tests/utils/bot-instance-lock.test.ts`
- `tests/app/start-bot-app.test.ts`
- `tests/runtime/paths.test.ts`

## Exit codes

- `7` — duplicate instance / Telegram polling conflict.
