---
slug: message-queue
status: approved
date-approved: 2026-07-13
intent: clear
pending-action: write .omo/plans/message-queue.md
approach: Add in-memory FIFO prompt queue that captures text/voice/photo/document prompts when the session is busy, and drains them automatically when the session becomes idle (SSE session_idle event). When queued, the user gets a "Your message has been queued (position #N)" status reply. An optional /queue command shows queue status.
---

# Draft: message-queue

## Components (topology ledger)
<!-- id | outcome (one line) | status: active|deferred | evidence path -->
| id | outcome | status | evidence |
|---|---|---|---|
| prompt-queue-manager | New PromptQueue class in src/app/managers with enqueue/dequeue/clear/size/isEmpty/peek | active | New file |
| processUserPrompt modification | Instead of returning false when session busy, enqueue prompt and reply "queued at position N" | active | src/bot/handlers/prompt.ts lines 216-221 |
| event-subscription drain hook | After foregroundSessionState.markIdle() in onSessionIdle, drain one queued prompt | active | src/bot/services/event-subscription-service.ts line ~994 |
| interaction-guard modification | Allow text prompts through during busy state (don't block them, let them reach processUserPrompt) | active | src/bot/middleware/interaction-guard-decision.ts line 152-182 |
| hander modifications | voice-handler, photo-handler, document-handler also need to pass through to processUserPrompt which now queues | active | All prompt-entry handlers |
| i18n strings | Add "queue.position", "queue.drained", "queue.full", "queue.empty", "queue.status" across 7 locales | active | src/i18n/*.ts |
| /queue command | Optional command to check queue status (position, estimated wait) | deferred | — |

## Open assumptions (announced defaults)
<!-- assumption | adopted default | rationale | reversible? -->
| assumption | adopted default | rationale | reversible? |
|---|---|---|---|
| Queue should be in-memory, not persisted | Simpler, no disk I/O, queue is ephemeral like current manager state | Yes, can persist later |
| Default max queue size | 10 items | Same as other limits in the bot (TASK_LIMIT=10, SESSIONS_LIST_LIMIT=10) | Yes, configurable |
| Only queue when `foregroundSessionState.isBusy()` | Interactive flows (questions, permissions, rename, task creation) should still block — user must complete those | No — those are different concerns |
| Voice/photo/document messages also queue when busy | NOT IMPLEMENTING in v1 — text only per user choice | No per current decision |
| After session idle, drain ONE prompt at a time | Process one per idle cycle; if more queued, next idle drains next | Yes, could drain all |
| No TTL/expiry on queued messages | Simple; user can clear queue with /abort or /detach | Yes, can add TTL later |
| Queue is per-bot (not per-session) since single-user | Bot has one chat, one session at a time | No |

## Findings (cited - path:lines)

### Current busy-blocking flow
- **Interaction guard** blocks text at middleware level when busy (`src/bot/middleware/interaction-guard-decision.ts:152-182`): only `/abort`, `/detach`, `/status`, `/help` pass through
- **processUserPrompt** double-checks via `isSessionBusy()` (`src/bot/handlers/prompt.ts:216-221`): returns false + "session busy" message
- **foregroundSessionState** tracks busy state (`src/app/managers/foreground-session-state-manager.ts:9-65`): Map<sessionId, {sessionId, directory, markedAt}>
- **assistantRunState** tracks active runs (`src/app/managers/assistant-run-state-manager.ts:24-97`)
- **attachManager** also has busy flag (`src/app/managers/attach-manager.ts:57-59`)

### Session-idle trigger (drain point)
- **onSessionIdle** callback in `event-subscription-service.ts:945-997`: fires when SSE signals session idle
- Marks `attachManager` idle, finishes `assistantRunState`, marks `foregroundSessionState.markIdle(sessionId)` at line 994
- Then calls `scheduledTaskRuntime.flushDeferredDeliveries()` — this is the pattern we follow for queue drain

### OpenClaw reference implementation
- PR #16501 (`openclaw/openclaw`): `TelegramInboundSubagentQueue` with global/per-chat concurrency limits (3 each), queue memory persistence, prefork dispatch, progress updates (queued→processing)
- Uses `pump()` pattern: message → enqueue → dispatch respecting inflight limits → status message → process → poll completion → update with final response
- Progress updates every 4s with typing heartbeat + snippet from latest assistant reply
- Our bot is simpler (single-user, single-session) so we don't need multi-chat concurrency or persistence

### All prompt-entry points
- `src/bot/routers/message-router.ts:155-196` — text messages → `processUserPrompt`
- `src/bot/routers/message-router.ts:123-133` — voice/audio → `handleVoiceMessage` → `processUserPrompt`
- `src/bot/routers/message-router.ts:143-147` — photo → `handlePhotoMessage` → `processUserPrompt`
- `src/bot/routers/message-router.ts:149-153` — document → `handleDocumentMessage` → `processUserPrompt`
- `src/bot/handlers/media-group-handler.ts:100-224` — media groups → `processUserPrompt`
- `src/bot/callbacks/command-catalog-callback-handler.ts:172-191` — commands → own busy check + prompt

## Decisions (with rationale)

1. **Create `PromptQueue` class** — Simple in-memory FIFO queue with typed entries (`QueuedPrompt`). Separate from existing managers to keep SRP.
2. **Modify `processUserPrompt` to enqueue instead of reject** — The core change. Check `foregroundSessionState.isBusy()` OR `isSessionBusy()` API call. If busy, enqueue and reply "queued at position N". Return a tri-state: `dispatched | queued | failed`.
3. **Modify interaction guard to allow text prompts during busy** — The guard currently blocks ALL non-command input when busy. Change: text/photo/voice/document input during busy but NO active interactive flow → allow through (will be queued by step 2).
4. **Drain on idle** — In `onSessionIdle` callback after `markIdle()`, check queue, dequeue next prompt, call `processUserPrompt` directly with stored params. This recurses: next idle → next queued prompt.
5. **Drain on abort/detach** — When user aborts or detaches, also check queue after the session becomes idle.
6. **Notify user** — Send "✅ Your prompt has been queued (position #N)". When dequeued, send "▶️ Processing queued prompt (positions left: N)".
7. **Skip queue when interactive flow active** — Questions, permissions, rename, task creation still block. Only queue for the generic busy case.

## Scope IN

- `src/app/managers/prompt-queue-manager.ts` — new file
- `src/bot/handlers/prompt.ts` — modify `processUserPrompt` signature/behavior
- `src/bot/middleware/interaction-guard-decision.ts` — modify busy block logic
- `src/bot/services/event-subscription-service.ts` — add drain call
- `src/bot/commands/abort-command.ts` — add drain call
- `src/bot/commands/detach-command.ts` — add drain call
- `src/i18n/en.ts`, `ru.ts`, `de.ts`, `fr.ts`, `es.ts`, `ar.ts`, `zh.ts` — add queue i18n strings
- `src/app/types/interaction.ts` — possibly add QueueInputType
- Unit tests for PromptQueue manager
- Integration test for queued prompt flow

## Scope OUT (Must NOT have)

- NO queue persistence across restart (in-memory only)
- NO per-chat concurrency limits (single-user)
- NO progress updates during queue wait (typing indicator, 4s heartbeat — overkill for this bot)
- NO changes to scheduled task runtime (already has its own delivery queue)
- NO `/queue` command in initial implementation (deferred)
- NO changes to command execution busy check (`command-catalog-callback-handler.ts` — that path has its own flow)

## Open questions

None — all resolved by defaults above.

## Approval gate
status: awaiting-approval
<!-- When exploration is exhausted and unknowns are answered, set status: awaiting-approval. -->
