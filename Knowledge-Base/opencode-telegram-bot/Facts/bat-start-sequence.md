# start-stack.bat — текущая последовательность запуска Windows

`start-stack.bat` — единственная точка запуска локального Windows-стека.

## Последовательность

1. `bot-guard.ps1` читает canonical/legacy lock и проверяет живого owner PID.
2. Если бот уже жив, launcher завершает работу успешно и не создаёт второй poller.
3. При отсутствии живого бота запускается/проверяется OpenCode server с нужным proxy environment.
4. Бот запускается из локального `dist/index.js`; сам процесс дополнительно захватывает atomic directory-lock.

## Запрещённые старые паттерны

- Не использовать `taskkill /f /im node.exe`.
- Не удалять instance lock без проверки владельца.
- Не запускать `node dist/index.js`, `npm start`, PM2 или NSSM параллельно как отдельный supervisor path.
- Windows batch/cmd launchers хранить с CRLF: LF-only файлы повреждают разбор `cmd.exe`.

Startup VBS, watchdog, `scripts/start-bot.bat`, PM2/NSSM compatibility wrappers и restart flow сходятся обратно в `start-stack.bat`.
