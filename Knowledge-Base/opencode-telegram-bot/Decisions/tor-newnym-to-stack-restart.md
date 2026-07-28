# ADR: Отказ от Tor NEWNYM в пользу полного рестарта стека

**Дата:** 2026-07-17
**Статус:** Реализовано

## Контекст

Команда `/id` ("смена личности") должна менять внешний IP адрес для работы с OpenCode.

## Рассматривалось

### Вариант A: Tor control NEWNYM

Отправка `SIGNAL NEWNYM` в Tor control порт (9051).

**Минусы:**
- Не гарантирует смену exit node — Tor сам решает, нужна ли смена
- OpenCode сервер держит TCP-пул соединений, которые не обновляются после NEWNYM
- Даже при смене exit node вероятность получить новый IP ≈ 50-60%
- Нужен пароль Tor control (распространение credentials)

### Вариант B: Полный рестарт стека (выбран)

Запуск `start-opencode.bat`, который убивает все старые процессы и запускает новые.

**Плюсы:**
- Новый процесс OpenCode = новое Tor-соединение → новая exit node с вероятностью ≈ 95%
- Не зависит от Tor control (пароли, версии протокола)
- Одновременно решает проблему перезапуска сервера (fresh state)
- Очищает все висячие процессы

**Минусы:**
- Даунтайм 20-40 секунд пока сервер перезапускается
- Требует корректного lifecycle управления (notifyUnavailable/notifyReady)

## Решение

Переписать `/id` — удалить Tor NEWNYM, выполнять полный рестарт стека.

```typescript
// id-command.ts
opencodeReadyLifecycle.notifyUnavailable("id_restart"); // сброс ready
exec("start "" start-opencode.bat"); // запуск батника
// батник убивает процессы → сборка → старт
```

## Последствия

- Добавлен `setTimeout(() => process.exit(0), 2000)` в `/id` — старый процесс бота завершается, чтобы не было дублирования
- Исправлен WMIC парсинг в `start-opencode.bat` (findstr вместо пропуска заголовка)
- Нужен `notifyUnavailable()` перед рестартом — иначе ready-флаг не сбросится

## Связанные файлы

- `src/bot/commands/id-command.ts`
- `start-opencode.bat`
- `src/opencode/ready-lifecycle.ts`

## Связанные факты

- [[opencode-telegram-bot/Facts/tor-ip-change-mechanism]]
- [[opencode-telegram-bot/Facts/ready-lifecycle-flow]]
- [[opencode-telegram-bot/Facts/bat-start-sequence]]
