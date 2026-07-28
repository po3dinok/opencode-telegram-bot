# Early Download: saveLocalCopy() до проверки capability

## Где находится

`src/app/services/file-download-service.ts` — `saveLocalCopy()`, `downloadTelegramFile()`

## Проблема

Файлы (фото, документы) не сохранялись локально, если модель не проходила capability check. При смене модели файлы были потеряны — приходилось пересылать их снова.

## Решение

**Качать файл до проверки capability, сохранять локально в `_incoming/`:**

1. `downloadTelegramFile()` вызывает `saveLocalCopy()` **всегда** — независимо от capabilities модели.
2. Файл сохраняется в `_incoming/` с именем `{timestamp}_{originalFilename}`.
3. Директория `_incoming/` создаётся автоматически при первом вызове.
4. Если модель поддерживает нужный тип — файл идёт как data URI в промпт.
5. Если не поддерживает — файл уже сохранён локально, можно использовать позже.

## Где скачивание происходит до проверки

- **`src/bot/handlers/photo-handler.ts`** — фото скачивается ДО вызова `getModelCapabilities()`
- **`src/bot/handlers/document-handler.ts`** — документы/изображения скачиваются ДО проверки capability

## Связанные файлы

- `src/app/services/file-download-service.ts` — `saveLocalCopy()`, `downloadTelegramFile()`
- `src/bot/handlers/photo-handler.ts`
- `src/bot/handlers/document-handler.ts`
