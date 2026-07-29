# Task 1: PromptQueue manager + QueuedPrompt type

**Status**: ✅ Complete

**Files created**:
- `src/app/managers/prompt-queue-manager.ts` (61 lines)

**Implementation**:
- `QueuedPrompt` interface: `chatId`, `text`, `fileParts`, `responseMode`, `timestamp`
- `PromptQueue` class with `MAX_SIZE = 10`, singleton export `promptQueue`
- Methods: `enqueue`, `dequeue`, `peek`, `clear`, `size`, `isEmpty`, `toArray`
- Exported `PROMPT_QUEUE_MAX_SIZE` constant

**Tests**: `tests/app/managers/prompt-queue-manager.test.ts` — 12 tests covering all methods including edge cases (empty queue, full queue, FIFO ordering, mutation safety)

**Verification**: `npm test` — all 12 PromptQueue tests pass
