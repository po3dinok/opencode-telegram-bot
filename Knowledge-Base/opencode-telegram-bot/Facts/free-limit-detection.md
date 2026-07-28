# Free Limit Exceeded Detection

## Где происходит

`src/bot/services/event-subscription-service.ts` — обработчик SSE событий от OpenCode.

## Как работает

При получении SSE события с ошибкой, код проверяет текст ошибки:

```typescript
const freeLimitPattern = /free usage|subscribe to go/i;
```

Если паттерн совпал:
1. Логирует `[WARN]` с деталями
2. Отправляет пользователю прямое сообщение через `ctx.api.sendMessage()`:
   - Текст: `t("bot.free_limit_exceeded")` (локализован)
   - Ссылка: https://opencode.ai/go
3. Не блокирует retry-механизм (бот продолжает попытки)

### Compact mode

В `setOnSessionRetry` при compact mode раньше был ранний `return` до проверки лимитов — пользователь видел только `"🔁 Повторяю запрос..."`.

Сейчас: перед `return` проверяем `normalizedMessage` на free limit / model limit. Если совпало — отправляем отдельное сообщение (`bot.free_limit_exceeded` / `bot.model_limit_error`) через `botInstance.api.sendMessage()`, потом `return`. Компакт-прогресс при этом обновляется на retry (чтобы пользователь видел, что идёт повтор).

## i18n

Ключ `bot.free_limit_exceeded` добавлен во все 7 локалей:
- `src/i18n/ru.ts` — русский
- `src/i18n/en.ts` — английский
- `src/i18n/uk.ts` — украинский
- `src/i18n/be.ts` — белорусский
- `src/i18n/pl.ts` — польский
- `src/i18n/fr.ts` — французский
- `src/i18n/zh.ts` — китайский

## Почему это было нужно

Раньше ошибка молча логировалась и ретраилась — пользователь видел «бот завис».
Теперь пользователь сразу получает уведомление о причине.
