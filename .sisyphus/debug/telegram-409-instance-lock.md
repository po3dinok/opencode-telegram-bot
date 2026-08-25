# Telegram 409 duplicate-instance investigation

## Symptom

The active bot periodically exits after Telegram reports HTTP 409: another `getUpdates` request has taken over polling for the same token.

## Evidence

- `logs/bot-2026-08-14_15-50-41_5264.log` records a 409 at `2026-08-14T17:03:46Z`.
- The current bot is PID 20612, started from `scripts/start-bot.bat` through Explorer at `2026-08-14 20:24:34` local time.
- `.bot-instance.lock` currently names PID 20612.
- `src/utils/bot-instance-lock.ts` stores the lock under `process.cwd()` and releases it by unconditional path deletion.
- The repository contains several independent launch paths (`scripts/start-bot.bat`, `restart-bot.bat`, `start-stack.bat`, NSSM/service scripts, Startup VBS, watchdog).

## Hypotheses

1. **Cross-working-directory duplicate:** another source/global/installed launch uses the same token but a different `process.cwd()`, so both processes acquire different `.bot-instance.lock` files. Evidence needed: runtime path design and service/launcher configuration.
2. **Non-owner release race:** a process that does not own the current lock deletes it during shutdown, allowing a third process to start. Evidence needed: bootstrap lifecycle and a deterministic ownership test.
3. **Independent launcher bypass:** `scripts/start-bot.bat` or `restart-bot.bat` starts the bot outside the guarded stack flow. This is confirmed structurally, but the in-process lock should still block same-CWD duplicates; it is likely an amplifier rather than the full cause.

## Next checks

- Inspect bootstrap release behavior and the canonical runtime/config path helpers.
- Inspect Startup VBS, NSSM service state/configuration, and any global installation processes.
- Add regression tests before modifying lock semantics.

## Verification notes

- A built second instance exited with code 7 after detecting live legacy owner PID 20612; the live process count remained unchanged.
- The first `start-stack.bat` probe failed because patching converted Windows batch files to LF endings, causing `cmd.exe` to drop leading characters while parsing lines. Normalize every changed `.bat`/`.cmd` file back to CRLF before repeating launcher QA.
