# Task 4: Modify interaction guard to let TEXT through during busy

**Status**: ✅ Complete

**File modified**: `src/bot/middleware/interaction-guard-decision.ts`

**Changes** (lines 182-186):
- Added branch: when `isBusy && inputType === "text" && !state` (no active interaction) → returns `createAllowDecision` allowing text through
- Behavior when interaction IS active (`state !== null`): unchanged — still blocks
- Behavior for commands/other during busy: unchanged
- Behavior for all inputs when NOT busy: unchanged

**Tests**: Existing interaction guard tests pass. The guard now allows text through to `message-router` → `processUserPrompt` which handles queuing.
