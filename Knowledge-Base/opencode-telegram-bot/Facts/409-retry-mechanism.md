# 409 Conflict: fail closed, без retry polling

Telegram `409 Conflict` означает, что тот же bot token уже использует другой `getUpdates` poller. Повторять `bot.start()` нельзя: retry создаёт crash/retry loop и маскирует двойной запуск.

Текущий механизм:

1. До инициализации бот захватывает общий atomic instance lock.
2. Если lock занят живым владельцем, новый процесс завершается с code 7 до polling.
3. Если Telegram всё же вернул 409, `startBotApp()` выставляет exit code 7, очищает runtime и освобождает только собственный lease.
4. Внешние launcher-ы не ретраят duplicate как сетевой сбой; guard оставляет работающий экземпляр нетронутым.

PM2 `ecosystem.config.cjs`, PM2 backoff и NSSM bot service больше не являются частью текущего процесса запуска.

Связано: [[PID-lock-and-409-protection]].
