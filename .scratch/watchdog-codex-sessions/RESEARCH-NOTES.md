# Watchdog Codex session export — research notes

Date: 2026-08-10

## Current state

- Watchdog implementation: `src/bot/kb-watcher.ts`.
- It watches `C:\Users\Student\Knowledge-Base-Sessions` as the QMD `sessions` collection.
- Every 15 minutes it runs only the OpenCode SQLite exporter:
  `C:\Users\Student\.agents\skills\session-export\export_session.py`.
- Codex transcripts exist under
  `C:\Users\Student\.codex\sessions\YYYY\MM\DD\rollout-*.jsonl`.
- Codex transcript records required for Markdown export:
  - `session_meta` -> `payload.id`, `payload.cwd`;
  - `event_msg/user_message` -> user text;
  - `event_msg/agent_message` -> assistant text.
- The official OpenAI configuration reference establishes `~/.codex` / `$CODEX_HOME`
  as the user configuration root, but does not document the internal rollout JSONL path.
  The JSONL layout therefore must be detected from local files and treated as internal.

## Existing failed path

- `C:\Users\Student\.codex\codex-session-export.ps1` is registered as a SessionEnd hook.
- Three hook payloads are currently stuck in `.codex\session-export-queue`.
- No Markdown files exist in `Knowledge-Base\Codex-Sessions`.
- The watchdog does not process Codex transcripts or that queue.

## Implementation decision

- Add a TypeScript Codex transcript exporter used directly by the watchdog.
- Destination: `C:\Users\Student\Knowledge-Base-Sessions`, so existing watcher and
  QMD `sessions` collection update/embed behavior applies without another collection.
- Use stable filenames containing the Codex session id.
- Re-export active/updated sessions only when Markdown content changed.
- Ignore malformed/incomplete JSONL lines; a later cycle will pick up appended data.
- Run once at watchdog startup and then through the existing 15-minute session-export cycle.
- Keep OpenCode and Codex export failures isolated so one source cannot block the other.

## Verification target

- Unit tests for JSONL parsing, Markdown rendering, idempotent writes, updates, and malformed lines.
- `npm run build`, focused Vitest, lint for touched source.
- Real exporter run produces Codex Markdown in `Knowledge-Base-Sessions` and a subsequent
  run reports unchanged files.
