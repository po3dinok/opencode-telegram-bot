# Task 5: Drain hooks in onSessionIdle + abort + detach

**Status**: ✅ Complete

**Helper function**: `drainNextQueuedPrompt()` (lines 140-278 in `src/bot/handlers/prompt.ts`):
- Checks queue is non-empty
- Checks bot context is available (botInstance/chatIdInstance)
- Checks current session exists
- Verifies session is actually idle via `isSessionBusy()` — if busy, re-enqueues and returns
- Dequeues prompt, builds parts, dispatches via `safeBackgroundTask` → `opencodeClient.session.promptAsync`
- Notifies user of drained/error state via i18n keys
- On error: marks session idle, logs, notifies user

**Drain call sites** (3 files):
1. `src/bot/services/event-subscription-service.ts` — 3 call sites after `markIdle()` (~lines 996, 1039, 1056)
2. `src/bot/commands/abort-command.ts` — 1 call site after `markIdle()` (line 30)
3. `src/bot/commands/detach-command.ts` — 1 call site after `markIdle()` (line 32)

**Test mocks updated**: `tests/bot/commands/abort.test.ts` and `tests/bot/commands/detach.test.ts` include `drainNextQueuedPrompt: vi.fn()` mock.
