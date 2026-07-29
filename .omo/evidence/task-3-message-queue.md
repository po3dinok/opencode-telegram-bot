# Task 3: Modify processUserPrompt to enqueue when busy

**Status**: ✅ Complete

**File modified**: `src/bot/handlers/prompt.ts`

**Changes** (lines 369-388):
- After `isSessionBusy()` returns true, calls `promptQueue.enqueue()` with the prompt params
- On success: replies `t("queue.position", { position })`, returns `true`
- On queue full: replies `t("queue.full", { maxSize })`, returns `false`
- Imported `promptQueue` and `PROMPT_QUEUE_MAX_SIZE`

**Not changed**: The `session_busy` i18n string remains (used by guard and command handler, per plan constraint).
