# message-queue - Work Plan

## TL;DR (For humans)

**What you'll get:** When the bot is busy generating a response, new TEXT messages are queued automatically instead of being rejected. The bot tells you "в очереди на позиции #N" и обрабатывает их по порядку, когда текущий任务 завершится.

**Why this approach:** Simple FIFO queue in memory — the bot is single-user with one chat/session, so we don't need OpenClaw's complex multi-chat queue. We hook into the existing `onSessionIdle` SSE event (already fires when a run completes) to drain the queue one-by-one.

**What it will NOT do:** Persist across restarts, queue voice/photo/document (v1 is text-only), add a `/queue` command (deferred), or allow queueing during interactive flows (questions/permissions/rename — those still block).

**Effort:** Medium
**Risk:** Low — queue is purely additive, no existing paths removed
**Decisions to sanity-check:** (1) Allowing text through the interaction guard during busy — previously blocked, now let through to be queued. (2) Queue size limit of 10. (3) Voice/photo/document NOT queued in v1.

Your next move: approve, and I write the plan. Full execution detail follows below.

---

> TL;DR (machine): Medium effort, low risk. New in-memory PromptQueue manager + modify processUserPrompt to enqueue when busy + modify interaction guard to let TEXT through during busy + drain on onSessionIdle. 6 todos in 2 waves. Text-only queue in v1.

## Scope
### Must have
- New `PromptQueue` class in `src/app/managers/prompt-queue-manager.ts` (enqueue, dequeue, peek, clear, size, isEmpty, toArray)
- Modify `processUserPrompt` to enqueue TEXT prompts when session is busy instead of returning false
- Modify interaction guard to let TEXT through during busy when no interactive flow is active
- Drain queue in `onSessionIdle` callback after `foregroundSessionState.markIdle()`
- Drain queue on `/abort` and `/detach` commands after session cleanup
- i18n strings: queue.position, queue.drained, queue.full, queue.drain_failed across all 7 locales
- Unit tests for PromptQueue
- Integration test for the full queue-flow through processUserPrompt mock

### Must NOT have (guardrails, anti-slop, scope boundaries)
- NO voice/photo/document queue in v1 (text only)
- NO persistence across restart (in-memory only)
- NO `/queue` command (deferred)
- NO per-chat or per-session concurrency limits
- NO typing-indicator heartbeat while queued
- NO changes to `command-catalog-callback-handler.ts` command busy check
- NO changes to `scheduledTaskRuntime` (has its own delivery queue)
- NO TTL/expiry on queued messages

## Verification strategy
- Test decision: TDD for PromptQueue manager + tests-after for integration
- Evidence: .omo/evidence/task-<N>-message-queue.test.ts

## Execution strategy
### Parallel execution waves
- Wave 1: New PromptQueue manager type + tests + i18n (no dependencies on each other)
- Wave 2: Modify processUserPrompt + interaction guard + drain hooks (depend on Wave 1)

### Dependency matrix
| Todo | Depends on | Blocks | Can parallelize with |
| --- | --- | --- | --- |
| 1. PromptQueue manager + types | — | 2, 3 | — |
| 2. i18n strings | — | 3 | 1 |
| 3. processUserPrompt modification | 1, 2 | 4 | — |
| 4. Interaction guard modification | 3 | 5 | — |
| 5. Drain hooks (onSessionIdle + abort/detach) | 4 | 6 | — |
| 6. Integration test | 5 | — | — |

## Todos

- [ ] 1. Create PromptQueue manager + QueuedPrompt type
  What to do / Must NOT do: Create `src/app/managers/prompt-queue-manager.ts` with:
  - `QueuedPrompt` interface: `{ chatId: number, text: string, fileParts: FilePartInput[], responseMode: PromptResponseMode, timestamp: number }`
  - `PromptQueue` class with: `MAX_SIZE = 10` (static), `enqueue() -> { position: number } | null`, `dequeue() -> QueuedPrompt | null`, `peek() -> QueuedPrompt | null`, `clear()`, `size -> number`, `isEmpty -> boolean`, `toArray() -> QueuedPrompt[]`
  - Export singleton `promptQueue`
  - Must NOT: persist to disk, emit events, have TTL logic, or depend on bot/OpenCode modules
  - Must NOT: import from grammY, opencode SDK, or any manager/service that depends on those
  Parallelization: Wave 1 | Blocked by: — | Blocks: 2, 3
  References: `src/app/managers/foreground-session-state-manager.ts` (Map pattern), `src/app/managers/assistant-run-state-manager.ts` (singleton pattern), `src/bot/handlers/prompt.ts:42-46` (PromptResponseMode type)
  Acceptance criteria:
  - `npm test` passes (new PromptQueue tests)
  - `promptQueue.enqueue({...})` returns `{ position: 1 }` on empty queue
  - `promptQueue.enqueue()` 11th item returns `null` (queue full)
  - `promptQueue.dequeue()` returns FIFO order
  - `promptQueue.clear()` empties the queue
  QA scenarios:
  - Unit test: enqueue 3 items, dequeue returns in order
  - Unit test: enqueue to max, next enqueue returns null
  - Unit test: dequeue from empty returns null
  - Unit test: clear empty queue is safe
  - Evidence: .omo/evidence/task-1-message-queue.md
  Commit: N

- [ ] 2. Add i18n strings across all 7 locales
  What to do / Must NOT do: Add the following keys to all locale files (`src/i18n/{en,ru,fr,es,de,ar,zh}.ts`):
  - "queue.position": "Your message has been queued. Position: {position}."
  - "queue.drained": "Processing queued prompt. Remaining in queue: {remaining}."
  - "queue.full": "Queue is full ({maxSize} max). Please wait or use /abort."
  - "queue.drain_failed": "Failed to process queued prompt. Remaining: {remaining}."
  Check `src/i18n/types.ts` for key type definitions and update if needed.
  Must NOT: use Google Translate; use existing locale files as style reference.
  Parallelization: Wave 1 (parallel with task 1) | Blocked by: — | Blocks: 3
  References: `src/i18n/en.ts:82-83`, `src/i18n/ru.ts:81-82`
  Acceptance criteria: All 7 locale files compile, existing tests pass
  QA: grep all locale files for the new keys
  Evidence: .omo/evidence/task-2-message-queue.md
  Commit: N

- [ ] 3. Modify processUserPrompt to enqueue text prompts when busy
  What to do / Must NOT do: In `src/bot/handlers/prompt.ts`:
  - Import `promptQueue` and the new i18n keys
  - After `isSessionBusy()` returns true (line ~217), instead of replying session_busy and returning false:
    a. Call `promptQueue.enqueue({ chatId: ctx.chat!.id, text, fileParts, responseMode, timestamp: Date.now() })`
    b. If enqueue returns null -> reply `t("queue.full", { maxSize: "10" })`, return false
    c. If enqueue returns `{ position }` -> reply `t("queue.position", { position: String(position) })`, return true
  - Must NOT: remove the session_busy i18n string (still used by guard and command handler)
  - Must NOT: change signature of processUserPrompt (still returns boolean)
  Parallelization: Wave 2 | Blocked by: 1, 2 | Blocks: 4
  References: `src/bot/handlers/prompt.ts:216-221` (busy check), `src/bot/handlers/prompt.ts:44-46` (PromptResponseMode)
  Acceptance criteria: When isSessionBusy() returns true, prompt is enqueued and user gets "queued" reply
  QA: Mock isSessionBusy to return true, call processUserPrompt, verify promptQueue.size() === 1 and reply contained "queued"
  Evidence: .omo/evidence/task-3-message-queue.md
  Commit: N

- [ ] 4. Modify interaction guard to let TEXT through during busy (no interactive flow)
  What to do / Must NOT do: In `src/bot/middleware/interaction-guard-decision.ts`:
  - In the isBusy block (lines 152-183):
    - If there IS an active interaction state (`state !== null`): keep existing behavior (block)
    - If there is NO active interaction state (`state === null`):
      - For `inputType === "command"`: keep existing behavior (only /abort, /detach, /status, /help)
      - For `inputType === "text"`: ALLOW through (will be queued by processUserPrompt)
      - For `inputType === "other"` (photo/voice/document): keep blocking (not queuing these in v1)
  - Return `createAllowDecision(inputType, state, command, true)` for the allowed case
  Must NOT: change behavior when interactive flow IS active
  Parallelization: Wave 2 | Blocked by: 3 | Blocks: 5
  References: `src/bot/middleware/interaction-guard-decision.ts:152-183`, `allowsBusyInteraction` at lines 21-23
  Acceptance criteria: When busy with no interaction, text reaches message-router. When busy WITH interaction, text is still blocked.
  QA: Unit test resolveInteractionGuardDecision with isBusy=true, state=null, inputType="text" -> allow=true
  Evidence: .omo/evidence/task-4-message-queue.md
  Commit: N

- [ ] 5. Add drain hooks in onSessionIdle + abort + detach
  What to do / Must NOT do:
  A. Create helper `async function drainNextQueuedPrompt()`. Put it in a shared utility or inline where needed. Best location: `src/bot/handlers/prompt.ts` (export it). It should:
    - If promptQueue.isEmpty() -> return
    - If no bot context (botInstance/chatIdInstance null) -> return
    - Dequeue next prompt
    - Notify user with t("queue.drained", { remaining: String(queue.size) })
    - Call processUserPrompt with stored params
    - On error: notify t("queue.drain_failed", { remaining: String(queue.size) })
  B. `src/bot/services/event-subscription-service.ts`:
    - Import `drainNextQueuedPrompt`
    - After EVERY `foregroundSessionState.markIdle(sessionId)` call (lines ~953, 959, 994, 1006, 1018, 1036, 1052), call `drainNextQueuedPrompt()`.
  C. `src/bot/commands/abort-command.ts`:
    - After `foregroundSessionState.markIdle(sessionId)` (line ~26), call `drainNextQueuedPrompt()`
  D. `src/bot/commands/detach-command.ts`:
    - After `foregroundSessionState.markIdle(currentSession.id)` (line ~30), call `drainNextQueuedPrompt()`
  Must NOT: drain more than one prompt per markIdle (each dequeued prompt triggers its own idle cycle)
  Parallelization: Wave 2 | Blocked by: 4 | Blocks: 6
  References: `src/bot/services/event-subscription-service.ts:945-997` (onSessionIdle), `src/bot/commands/abort-command.ts:26`, `src/bot/commands/detach-command.ts:30`
  Acceptance criteria: Queue with items + session idle -> next prompt is dequeued and processed
  QA: Integration mock: enqueue 2 prompts, fire idle -> first dequeued, fire idle again -> second dequeued
  Evidence: .omo/evidence/task-5-message-queue.md
  Commit: N

- [ ] 6. End-to-end integration tests
  What to do / Must NOT do:
  - `tests/app/managers/prompt-queue-manager.test.ts`: already created in task 1 (verify thoroughness)
  - `tests/bot/handlers/queue-integration.test.ts`:
    a. Mock isSessionBusy to return true
    b. Call processUserPrompt -> verify prompt queued, "queued" reply sent
    c. Mock isSessionBusy to return false
    d. Call drainNextQueuedPrompt -> verify prompt dequeued, opencodeClient.session.promptAsync called
    e. Verify "drained" reply sent
  - Must NOT: require running OpenCode server
  Parallelization: Wave 3 | Blocked by: 5 | Blocks: —
  References: `tests/bot/handlers/voice.test.ts`, `tests/bot/middleware/interaction-guard.test.ts`
  Acceptance criteria: `npm test` passes including the new integration test
  QA: Run `npm test -- --run`
  Evidence: .omo/evidence/task-6-message-queue.md
  Commit: N

## Final verification wave
- [ ] F1. Plan compliance audit: All 6 todos completed, no scope creep
- [ ] F2. Code quality review: TypeScript strict mode, no `any`, no console.log, no unhandled promises
- [ ] F3. Real manual QA: Run bot, send prompt while busy -> verify "queued" reply, wait for idle -> verify queued prompt is processed
- [ ] F4. Scope fidelity: Only the listed files changed, no stray modifications

## Commit strategy
Single commit when all todos pass: `feat: add message queue for text prompts when session is busy`

## Success criteria
All of the following must be true:
1. Sending text while the previous run is still active -> shows "queued at position 1"
2. When the current run completes -> queued prompt is automatically sent to OpenCode
3. Multiple texts while busy -> they queue in FIFO order, each gets a position number
4. Queue full (10) -> new text shows "Queue is full"
5. /abort while queued items exist -> drains the queue
6. Interactive flows (questions, permissions) still block during busy (unchanged)
7. Voice/photo/document during busy still blocked (unchanged in v1)
8. All i18n strings present in all 7 locales
9. `npm test`, `npm run build`, `npm run lint` pass
