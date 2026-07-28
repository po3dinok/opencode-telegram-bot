# Смена IP через Tor

## Проблема

Tor control `signal NEWNYM` через порт 9051 не гарантирует смену exit node.
OpenCode сервер держит TCP-пул соединений, которые не обновляются после NEWNYM.

## Рабочий способ

Для надёжной смены IP нужно **полностью перезапустить OpenCode сервер**:
1. Убить все старые opencode/node процессы
2. Перезапустить `start-opencode.bat`
3. Tor-соединение создаётся заново при spawn нового процесса
4. Вероятность получить новый exit node ≈ 95%

## Реализация в `/id`

Команда `/id` теперь:
1. Зовёт `notifyUnavailable("id_restart")` — сбрасывает ready флаг
2. Запускает `start "" start-opencode.bat` через `child_process.exec()`
3. Батник убивает все старые процессы + сервер + перезапускает

## Tor конфигурация

- SOCKS5 прокси: `127.0.0.1:8888`
- Tor control: `127.0.0.1:9051` (password: чёрный ящик — берётся из .env или torrc)
- В OpenCode передаётся через `HTTP_PROXY`, `HTTPS_PROXY` env vars

## Связанные файлы

- `src/bot/commands/id-command.ts`
- `src/opencode/process.ts` (передача proxy env)
- `start-opencode.bat`
