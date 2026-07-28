# start-opencode.bat — Процесс запуска

## Назначение

Батник для полного старта стека: OpenCode сервер + Telegram бот.

## Порядок действий

1. **Kill старых процессов:**
   ```
   taskkill /f /fi "WINDOWTITLE eq opencode-telegram-bot*" 2>nul
   taskkill /f /fi "WINDOWTITLE eq opencode*" 2>nul
   taskkill /f /im node.exe 2>nul
   taskkill /f /im opencode* 2>nul
   ```
   ⚠️ `taskkill /f /im node.exe` убивает ВСЕ node процессы — это overkill, но гарантирует чистоту.

2. **Сборка:**
   ```
   cd /d "C:\Users\Student\Desktop\opencode-telegram-bot"
   npm run build
   ```

3. **Запуск OpenCode сервера:**
   ```
   start "opencode-server" cmd /c "opencode"
   ```

4. **Запуск бота:**
   ```
   start "opencode-telegram-bot" cmd /c "npm start"
   ```

## Проблемы

- Сборка (`npm run build`) может идти долго (TypeScript компиляция)
- Если старые процессы не убиты до конца, порты разъезжаются (4096 vs 4097)
- При повторном запуске без убийства — множество батников наслаиваются

## После правок в сессии 2026-07-17

- Батник убивает глобального npm-бота тоже
- Удалён `@grinev/opencode-telegram-bot` глобально
- Используется только локальная версия
