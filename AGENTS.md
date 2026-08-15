## Memory Gate Protocol (HARD)

**Правило:** QMD используется для загрузки или обновления контекста, а не перед каждым сообщением. Результат поиска учитывается во всей продолжающейся задаче.

### HARD BLOCK (нарушение = сбой системы)

**Без стартовой загрузки памяти нельзя начинать новую рабочую сессию.** После загрузки можно отвечать и использовать инструменты без повторного QMD, пока сохраняется тот же контекст задачи.

### При старте сессии (всегда — молча, без объявлений)

**Перед любыми QMD запросами — загрузить личность:**

```typescript
Read "C:\Users\Student\Knowledge-Base\Identity\SOUL.md"
Read "C:\Users\Student\Knowledge-Base\Identity\IDENTITY.md"
Read "C:\Users\Student\Knowledge-Base\Persona\Владимир.md"
```

Затем три QMD запроса через MCP ДО любого инструментального действия:

```typescript
// 1. Что в работе
qmd_query({ searches: [{ type: "vec", query: "текущая работа статус проекта" }], limit: 3, collections: ["C:\\Users\\Student\\Knowledge-Base"] })
// 2. Последние изменения
qmd_query({ searches: [{ type: "vec", query: "последняя активность изменения проект" }], limit: 3, collections: ["C:\\Users\\Student\\Knowledge-Base"] })
// 3. Недавние ошибки
qmd_query({ searches: [{ type: "vec", query: "ошибка баг проблема не работало" }], limit: 3, collections: ["C:\\Users\\Student\\Knowledge-Base"] })
```

Без этого — ответ не начинается. Всё выполняется без сообщений в чат.

### Когда выполнять повторный поиск

- при смене темы или новой задаче;
- для восстановления состояния, решений или ошибок;
- при новых противоречащих фактах, compaction, перезапуске или длительном перерыве;
- перед значимой реализацией для проверки ErrorLog/Facts.

**Не выполнять повторный QMD** для подтверждений, коротких уточнений, статусов, todo-continuation и промежуточных шагов той же задачи.

`rg` — fallback для точных совпадений, когда семантический поиск не дал результата.

---

# AGENTS.md

Instructions for AI agents working on this project.

## About the project

**opencode-telegram-bot** is a Telegram bot that acts as a mobile client for OpenCode.
It lets a user run and monitor coding tasks on a local machine through Telegram.

Functional requirements, features, and development status are in [PRODUCT.md](./PRODUCT.md).

## Technology stack

- **Language:** TypeScript 5.x
- **Runtime:** Node.js 20+
- **Package manager:** npm
- **Configuration:** environment variables (`.env`)
- **Logging:** custom logger with levels (`debug`, `info`, `warn`, `error`)

### Core dependencies

- `grammy` - Telegram Bot API framework (https://grammy.dev/)
- `@grammyjs/menu` - inline keyboards and menus
- `@opencode-ai/sdk` - official OpenCode Server SDK
- `dotenv` - environment variable loading

### Test dependencies

- Vitest
- Mocks/stubs via `vi.mock()`

### Code quality

- ESLint + Prettier
- TypeScript strict mode

## Architecture

### Main components

1. **Bot Layer** - grammY setup, middleware, commands, callback handlers
2. **OpenCode Client Layer** - SDK wrapper and SSE event subscription
3. **State Managers** - session/project/settings/question/permission/model/agent/variant/keyboard/pinned
4. **Summary Pipeline** - event aggregation and Telegram-friendly formatting
5. **Process Manager** - local OpenCode server process start, stop, and status
6. **Runtime/CLI Layer** - runtime mode, config bootstrap, CLI commands
7. **I18n Layer** - localized bot and CLI strings to multiple languages

### Data flow

```text
Telegram User
  -> Telegram Bot (grammY)
  -> Managers + OpenCodeClient
  -> OpenCode Server

OpenCode Server
  -> SSE Events
  -> Event Listener
  -> Summary Aggregator / Tool Managers
  -> Telegram Bot
  -> Telegram User
```

### State management

- Persistent state is stored in `settings.json`.
- Active runtime state is kept in dedicated in-memory managers.
- Session/project/model/agent context is synchronized through OpenCode API calls.
- The app is currently single-user by design.

## AI agent behavior rules

### Communication

- **Response language:** Reply in the same language the user uses in their questions.
- **Clarifications:** If plan confirmation is needed, use the `question` tool. Do not make major decisions (architecture changes, mass deletion, risky changes) without explicit confirmation.

### Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

### Git

- **Commits:** Never create commits automatically. Commit only when the user explicitly asks.

### Windows / PowerShell

- Keep in mind the runtime environment is Windows.
- Avoid fragile one-liners that can break in PowerShell.
- Use absolute paths when working with file tools (`read`, `write`, `edit`).
- Start the Telegram bot only through the single guarded stack entrypoint. Every launcher and supervisor must share an atomic instance lock; never add an independent auto-start path or remove a live lock unconditionally. A Telegram `409 Conflict` is a duplicate-instance incident, not a retryable API outage.

### Learn — обучение агента

**Capture knowledge continuously — don't let lessons evaporate.**

Два слоя: `memory` (хранилище Facts/ErrorLog/SQLite) и `learn` (анализатор + создание скиллов).
Полный протокол — в скилле `learn` (`~/.agents/skills/learn/SKILL.md`).

**Фаза 1 — Сбор сигналов (всегда в работе):**
- User corrections, preferences, or repeated patterns → capture
- Errors, dead ends, bug root causes → capture (записать в ErrorLog)
- New facts about config, tools, environment → capture

**Фаза 2 — Запись в память (через `memory`):**
- Факт → `Knowledge-Base/<Project>/Facts/<Topic>.md`
- Ошибка → `Knowledge-Base/<Project>/ErrorLog.md`
- Предпочтение → `~/.autolearn/personas/default/user-profile.md`

**Фаза 3 — Создание скиллов (адаптивный порог):**
- Безопасность/runtime-падение → порог 1 повтор
- Баги/code-паттерны → порог 2 повтора
- Предпочтения → порог 1 повтор
- Косметика → порог 4+ повтора
- Скилл пишется в `~/.agents/skills/<name>/SKILL.md` (кросс-проектный)

**Фаза 4 — Duty Cycle (каждые 5 todo):**
- Сканирование ErrorLog на повторяющиеся категории
- Кросс-проектный обзор: grep по `Knowledge-Base/*/ErrorLog.md`
- Feedback loop: проверка, что созданные скиллы используются
- GC: архивация фактов старше 90 дней

**Фаза 5 — Обобщение (каждые 3 duty cycle):**
- Объединение пересекающихся скиллов
- Продвижение повторяющихся паттернов в AGENTS.md

**Триггеры:**
- Каждые 5 todo → duty cycle
- Раз в день (первый todo) → duty cycle (даже если счётчик не накоплен)
- Раз в неделю → обобщение + полный feedback loop
- Баг найден → ErrorLog
- «запомни», «зафиксируй», «сохрани» → записать
- Архитектурное решение → факт + обоснование
- Ручной: «проанализируй сессию», «проверь скиллы», «GC»

## Coding rules

### Language

- Code, identifiers, comments, and in-code documentation must be in English.
- User-facing Telegram messages should be localized through i18n.

### Code style

- Use TypeScript strict mode.
- Use ESLint + Prettier.
- Prefer `const` over `let`.
- Use clear names and avoid unnecessary abbreviations.
- Keep functions small and focused.
- Prefer `async/await` over chained `.then()`.

### Error handling

- Use `try/catch` around async operations.
- Log errors with context (session ID, operation type, etc.).
- Send understandable error messages to users.
- Never expose stack traces to users.

### Bot commands

The command list is centralized in `src/bot/commands/definitions.ts`.

```typescript
const COMMAND_DEFINITIONS: BotCommandI18nDefinition[] = [
  { command: "status", descriptionKey: "cmd.description.status" },
  { command: "new", descriptionKey: "cmd.description.new" },
  { command: "abort", descriptionKey: "cmd.description.stop" },
  { command: "sessions", descriptionKey: "cmd.description.sessions" },
  { command: "projects", descriptionKey: "cmd.description.projects" },
  { command: "rename", descriptionKey: "cmd.description.rename" },
  { command: "opencode_start", descriptionKey: "cmd.description.opencode_start" },
  { command: "opencode_stop", descriptionKey: "cmd.description.opencode_stop" },
  { command: "help", descriptionKey: "cmd.description.help" },
];
```

Important:

- When adding a command, update `definitions.ts` only.
- The same source is used for Telegram `setMyCommands` and help/docs.
- Do not duplicate command lists elsewhere.

### Logging

The project uses `src/utils/logger.ts` with level-based logging.

Log files:

- In source mode logs are stored `<project root>/logs` by default.
- Each source-mode bot run writes to a separate file named `bot-YYYY-MM-DD_HH-MM-SS_<pid>.log`.
- The `logs/` directory is gitignored, so search inside it directly: use `path: "logs"` with `pattern: "*.log"`.
- Installed mode writes under the installed app home `logs` directory and uses daily files named `bot-YYYY-MM-DD.log`.

Levels:

- **DEBUG** - detailed diagnostics (callbacks, keyboard build, SSE internals, polling flow)
- **INFO** - key lifecycle events (session/task start/finish, status changes)
- **WARN** - recoverable issues (timeouts, retries, unauthorized attempts)
- **ERROR** - critical failures requiring attention

Use:

```typescript
import { logger } from "../utils/logger.js";

logger.debug("[Component] Detailed operation", details);
logger.info("[Component] Important event occurred");
logger.warn("[Component] Recoverable problem", error);
logger.error("[Component] Critical failure", error);
```

Important:

- Do not use raw `console.log` / `console.error` directly in feature code; use `logger`.
- Put internal diagnostics under `debug`.
- Keep important operational events under `info`.
- Default level is `info`.

## Testing

### What to test

- Unit tests for business logic, formatters, managers, runtime helpers
- Integration-style tests around OpenCode SDK interaction using mocks
- Focus on critical paths; avoid over-testing trivial code

### Test structure

- Tests live in `tests/` (organized by module)
- Use descriptive test names
- Follow Arrange-Act-Assert
- Use `vi.mock()` for external dependencies

## OpenCode SDK quick reference

```typescript
import { createOpencodeClient } from "@opencode-ai/sdk";

const client = createOpencodeClient({ baseUrl: "http://localhost:4096" });

await client.global.health();

await client.project.list();
await client.project.current();

await client.session.list();
await client.session.create({ body: { title: "My session" } });
await client.session.prompt({
  path: { id: "session-id" },
  body: { parts: [{ type: "text", text: "Implement feature X" }] },
});
await client.session.abort({ path: { id: "session-id" } });

const events = await client.event.subscribe();
for await (const event of events.stream) {
  // handle SSE event
}
```

Full docs: https://opencode.ai/docs/sdk

## Workflow

1. Read [PRODUCT.md](./PRODUCT.md) to understand scope and status.
2. Inspect existing code before adding or changing components.
3. Align major architecture changes (including new dependencies) with the user first.
4. Add or update tests for new functionality.
5. After code changes, run quality checks: `npm run build`, `npm run lint`, and `npm test`.
6. Update checkboxes in `PRODUCT.md` when relevant tasks are completed.
7. Keep code clean, consistent, and maintainable.

### Knowledge-Base

- `Knowledge-Base/opencode-telegram-bot/State.md` — состояние проекта (читать первым)
- `Knowledge-Base/opencode-telegram-bot/Хроника.md` — хронология изменений
- `Knowledge-Base/opencode-telegram-bot/Facts/` — накопленные знания (архитектура, потоки, факты)
- `Knowledge-Base/opencode-telegram-bot/Decisions/` — архитектурные решения
