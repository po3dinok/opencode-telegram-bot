# Plan: View-only subagent text streaming

## Goal
Stream subagent text/reasoning messages to Telegram chat when the subagent is "focused" via ◀/▶ navigation. Subagents remain view-only — no user input acceptance.

## Files changed

### `src/app/managers/summary-aggregation-manager.ts`

1. Import `subagentFocusManager`
2. Add `isFocusedSubagentSession(sessionId: string): boolean` helper
3. `handleMessageUpdated()`:
   - Tracked child block: keep `updateSubagentFromAssistantMessage()`, return early if NOT focused, else fall through
   - Session guard: change from `sessionID !== currentSessionId` to `&& !isFocusedSubagentSession`
   - `onCompleteCallback`: pass `info.sessionID` instead of `this.currentSessionId`
4. `handleMessagePartUpdated()`:
   - Tracked child block: keep tool handling, then filter by `part.type !== "text" && !== "reasoning"` and `!isFocusedSubagentSession` → return
   - Otherwise fall through to text/reasoning processing
5. `applyTextDelta()` session guard: add `&& !isFocusedSubagentSession`
6. `applyThinkingDelta()` session guard: add `&& !isFocusedSubagentSession`

### `src/bot/services/event-subscription-service.ts`

1. `onPartial` callback: accept `focusedSessionId === sessionId` alongside `currentSession.id === sessionId`
2. `onComplete` callback: same
3. `onThinking` callback: same
4. `onThinkingFinished` callback: same

## Risks
- messageCount increments for subagents (cosmetic, in pinned summary)
- typing indicator activates for subagent messages (acceptable)
- Subagent tokens already tracked via `updateSubagentFromAssistantMessage` — no change needed
- SSE is sequential, interleaving unlikely
