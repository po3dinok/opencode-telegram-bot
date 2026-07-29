# subagent-monitoring - Work Plan

## TL;DR (For humans)
<!-- Fill this LAST, after the detailed plan below is written, so it summarizes the REAL plan. -->

**What you'll get:** Left/right navigation buttons (◀ ▶) in the pinned message to switch between parent session and individual subagent views. Each view shows only that agent's activity.

**Why this approach:** Inline keyboard in the pinned message is cleaner than Reply Keyboard (callback data vs text interception). The pinned message is already a live status display — adding controls there is natural. A separate SubagentFocusManager keeps focus logic independent from session selection.

**What it will NOT do:** Send prompts to subagents, fork subagent sessions, change the Reply Keyboard layout, or add direct subagent selection by name.

**Effort:** Medium
**Risk:** Low — no changes to event subscription or session management; pure view-layer addition
**Decisions to sanity-check:** Navigation model (linear cycling vs direct selection), view scope (exclusive vs contextual), keyboard placement (inline vs reply)

Your next move: approve and I'll start execution. Full execution detail follows below.

---

> TL;DR (machine): Medium effort, Low risk. New SubagentFocusManager + inline nav keyboard in pinned message + callback handler + view filtering in event-subscription. 6 todos.

## Scope
### Must have
- SubagentFocusManager that tracks `focusedSessionId` (null = parent)
- Navigation inline keyboard row in pinned message (◀ and ▶ buttons)
- Callback handler for `subagent:nav:left` / `subagent:nav:right`
- View filtering: when subagent focused, show only that subagent in 🧩 cards
- Wire callback handler into callback-router.ts
- Update pinned message when focus changes

### Must NOT have (guardrails, anti-slop, scope boundaries)
- No changes to Reply Keyboard layout (keyboard-manager.ts, main-reply-keyboard.ts)
- No changes to SSE subscription or event routing in opencode/events.ts
- No changes to summaryAggregator's core subagent tracking
- No direct subagent selection by name or pagination — cycling only
- No sending prompts to focused subagent
- No forking or modifying subagent sessions
- No persistence of focus state across bot restarts

## Verification strategy
- Test decision: tests-after — unit tests for SubagentFocusManager logic, manual QA for Telegram UI
- Evidence: .omo/evidence/task-1-subagent-monitoring.log

## Execution strategy
### Parallel execution waves
- Wave 1: SubagentFocusManager (foundation — no UI dependencies)
- Wave 2: Navigation keyboard builder + callback handler + callback-router wiring (can run after Wave 1)
- Wave 3: View filtering in event-subscription + pinned message update on focus change (depends on Waves 1-2)

### Dependency matrix
| Todo | Depends on | Blocks | Can parallelize with |
|---|---|---|---|
| 1. SubagentFocusManager | — | 2, 3 | — |
| 2. Navigation keyboard + callback handler | 1 | 3 | — |
| 3. View filtering + pinned message update | 1, 2 | — | — |

## Todos
- [ ] 1. `src/app/managers/subagent-focus-manager.ts`: Create SubagentFocusManager
  What to do / Must NOT do: Create a new singleton SubagentFocusManager class. Tracks `focusedSessionId: string | null` (null = parent, string = subagent session ID). Methods: `focusParent()`, `focusNext(subagentSessionIds: string[])`, `focusPrevious(subagentSessionIds: string[])`, `getFocusedSessionId()`, `getFocusedIndex(): number`. Fires `onFocusChange` callback. Focus wraps around (past last → parent, before parent → last). Must NOT touch any UI or other managers.
  Parallelization: Wave 1 | Blocked by: — | Blocks: 2, 3
  References: `src/app/managers/` — follow singleton pattern from `summary-aggregation-manager.ts`
  Acceptance criteria: Unit test: focus cycles correctly through [null, id1, id2, id3]; `getFocusedIndex()` returns correct position; `onFocusChange` fires on every change. `npm test` passes.
  QA scenarios: happy + edge (empty list, single subagent), Evidence .omo/evidence/task-1-subagent-monitoring.log
  Commit: N

- [ ] 2. `src/bot/pinned/`: Build navigation inline keyboard + integrate into pinned message
  What to do / Must NOT do:
    1. Create `src/bot/menus/subagent-nav-menu.ts`:
       - Export `SUBAGENT_NAV_CALLBACK_PREFIX = "subagent:nav:"`
       - Export `buildSubagentNavKeyboard(focusedSessionId: string | null, subagentCount: number): InlineKeyboard`
         - If `subagentCount === 0`: return empty keyboard (no buttons)
         - Row: [◀] [current label: "Parent" or "Subagent N/M"] [▶]
         - Callback data: `subagent:nav:left`, `subagent:nav:right`
         - Label for middle button depends on focus state
       - Export `parseSubagentNavCallback(data: string): "left" | "right" | null`
    2. Modify `pinnedMessageManager`:
       - After building the main pinned message text, if subagents exist (`subagentStats` is non-empty), append the nav keyboard via `buildSubagentNavKeyboard()`
       - Must NOT interfere with existing pinned message formatting (`formatMessage()`)
    3. Must NOT modify Reply Keyboard, must NOT add any new dependencies
  Parallelization: Wave 2 | Blocked by: 1 | Blocks: 3
  References: `src/bot/menus/session-selection-menu.ts` (callback prefix + builder pattern), `src/bot/pinned/pinned-message-manager.ts` (pinned message flow)
  Acceptance criteria: `buildSubagentNavKeyboard` returns correct InlineKeyboard with ◀/▶ buttons for 1+ subagents; empty keyboard for 0 subagents. Pinned message includes nav row when subagents exist. `npm test` passes.
  QA scenarios: 0 subagents (no keyboard shown), 1 subagent, 3 subagents. Evidence .omo/evidence/task-2-subagent-monitoring.log
  Commit: N

- [ ] 3. `src/bot/callbacks/subagent-navigation-callback-handler.ts`: Create callback handler
  What to do / Must NOT do:
    - Create handler file with `export async function handleSubagentNavigation(ctx: Context): Promise<boolean>`
    - Check `ctx.callbackQuery?.data` for `subagent:nav:` prefix — return false if no match
    - Parse direction: left or right
    - Read current subagent list from `summaryAggregator` (via `subagentOrder`/`subagentStates` or existing API)
    - Call `subagentFocusManager.focusNext()` or `focusPrevious()`
    - Trigger pinned message update via `pinnedMessageManager.updatePinnedMessage()`
    - Must NOT change `currentSessionId`, must NOT send messages to subagent
    - Must NOT import or modify `event-subscription-service.ts`
  Parallelization: Wave 2 | Blocked by: 1 | Blocks: 3
  References: `src/bot/callbacks/agent-selection-callback-handler.ts` (simple handler template), `src/bot/callbacks/callback-router.ts` (routing pattern)
  Acceptance criteria: Handler returns true for `subagent:nav:left`/`right`, false for unknown data. Focus changes correctly. `npm test` passes.
  QA scenarios: tap ◀ on parent → wraps to last; tap ▶ on last → wraps to parent. Evidence .omo/evidence/task-3-subagent-monitoring.log
  Commit: N

- [ ] 4. `src/bot/callbacks/callback-router.ts`: Wire navigation handler
  What to do / Must NOT do:
    - Import `handleSubagentNavigation` from new handler file
    - Add to sequential call chain (after `handleMcpsCallback` is fine — no priority needed)
    - Add to unknown-callback guard condition
    - Must NOT reorder existing handlers or change routing logic
  Parallelization: Wave 2 | Blocked by: 3 | Blocks: —
  References: `src/bot/callbacks/callback-router.ts:40-137`
  Acceptance criteria: Handler is called on every callback; subagent:nav callbacks are consumed; unknown-callback guard still works for other data.
  QA scenarios: send fake `subagent:nav:left` → returns true; send unknown data → returns false, shows unknown_command toast. Evidence .omo/evidence/task-4-subagent-monitoring.log
  Commit: N

- [ ] 5. `src/bot/services/event-subscription-service.ts`: Filter subagent display by focus
  What to do / Must NOT do:
    - In the `onSubagent` callback (around line 688-784), before rendering subagent cards:
      - Call `subagentFocusManager.getFocusedSessionId()`
      - If focused on a specific subagent session ID, filter the `subagents` array to only include that subagent
      - If focused on parent (null), show all (existing behavior)
      - Must NOT change pinned message behavior — pinned message always shows all subagent stats
    - Must NOT modify the `onSubagent` callback registration or other event handling
    - Must NOT change compact progress streamer behavior
    - Must NOT import the focus manager directly — use a method or pass it via deps
  Parallelization: Wave 3 | Blocked by: 1, 2 | Blocks: —
  References: `src/bot/services/event-subscription-service.ts:688-784`
  Acceptance criteria: When subagent is focused, 🧩 cards show only that subagent. When parent is focused, all subagents shown. Pinned message always shows all stats.
  QA scenarios: focus subagent 1 of 3 → cards show only subagent 1; focus parent → all 3 shown; focus changes while subagents updating → view updates. Evidence .omo/evidence/task-5-subagent-monitoring.log
  Commit: N

- [ ] 6. `src/bot/pinned/pinned-message-manager.ts`: Update pinned message on focus change
  What to do / Must NOT do:
    - In `updateSubagentStats()` or `formatMessage()`: when building the nav keyboard, pass the current focus state
    - Ensure the nav keyboard's middle button label shows the current focus: "Parent" or "Subagent: {description}"
    - Ensure the pinned message triggers a re-render when focus changes (the focus change handler in todo 3 calls `updatePinnedMessage()`)
    - Must NOT break existing pinned message formatting when no subagents exist
  Parallelization: Wave 3 | Blocked by: 1, 2 | Blocks: —
  References: `src/bot/pinned/pinned-message-manager.ts`
  Acceptance criteria: Pinned message shows correct focus label in nav row. Tapping ◀/▶ updates the label. No nav row when no subagents.
  QA scenarios: focus parent → label "Parent"; focus subagent → "Subagent: fix test bug". Evidence .omo/evidence/task-6-subagent-monitoring.log
  Commit: N

## Final verification wave
- [ ] F1. Plan compliance audit — verify todos cover all scope items, no scope creep
- [ ] F2. Code quality review — review each file for unnecessary complexity
- [ ] F3. Real manual QA — run bot, create subagents, test ◀/▶ navigation, verify cards filter correctly
- [ ] F4. Scope fidelity — confirm no changes to Reply Keyboard, SSE connection, or session management

## Commit strategy
No commits — user will decide when to commit.

## Success criteria
1. User can tap ◀/▶ in pinned message to cycle between parent and subagent views
2. 🧩 cards show only the focused agent's info
3. Pinned message shows which agent is currently focused
4. Prompts still go to parent session (focus is view-only)
5. Everything works with 0, 1, and 3+ subagents
