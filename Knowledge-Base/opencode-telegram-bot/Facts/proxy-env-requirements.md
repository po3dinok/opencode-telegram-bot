# Proxy Environment Requirements

## Проблема

`ChildProcess.spawn()` не наследует автоматически переменные окружения `HTTP_PROXY`/`HTTPS_PROXY`. 
OpenCode SDK (`opencode.exe`) не читает системные proxy-настройки — нужно передавать явно.

## Где используется

При запуске OpenCode сервера через `startLocalOpencodeServer()` в `src/opencode/process.ts`.

## Обязательные env vars

```typescript
const env: NodeJS.ProcessEnv = {
  ...process.env,              // наследуем всё остальное
  HTTP_PROXY: proxyUrl,        // http://127.0.0.1:8888
  HTTPS_PROXY: proxyUrl,       // http://127.0.0.1:8888
  NO_PROXY: "localhost,127.0.0.1",
};
```

## Почему это важно

- OpenCode сервер делает запросы к API (Anthropic, OpenAI и т.д.)
- Без прокси запросы идут напрямую — IP не скрывается
- При перезапуске сервера (через `/id` или process manager) новое окружение не наследуется автоматически

## Правило

Всегда передавать `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` при spawn любого дочернего процесса,
который должен работать через Tor-прокси.
