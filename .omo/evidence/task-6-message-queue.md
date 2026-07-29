# Task 6: End-to-end integration tests

**Status**: ✅ Complete

**Tests created**:
- `tests/bot/handlers/prompt-queue-drain.test.ts` (228 lines) — 6 tests covering:
  - Empty queue returns false
  - No current session returns false
  - Session still busy re-enqueues and returns false
  - Successful dispatch marks session busy and calls promptAsync
  - Correct promptAsync options (model, agent, parts)
  - SafeBackgroundTask called with proper taskName

**Test design**:
- Full mocking of OpenCode SDK, session service, foreground/assistant state, attach service
- Uses `vi.hoisted()` for mock state management
- `setPromptBotContext()` to set up bot API mock
- Tests run without requiring OpenCode server

**Verification**: All 6 drain tests pass in `npm test`.
