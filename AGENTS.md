# OpenCode Telegram Bot integration

This is a single-user Telegram client for OpenCode. Follow the workspace and global
`AGENTS.md`; this file records only project facts and boundaries.

## Project facts

- TypeScript / Node.js / npm; consult the current `package.json`, scripts, source and
  CI for exact versions and commands. The product scope and current status are in
  [PRODUCT.md](./PRODUCT.md); read the parts relevant to the task, not necessarily
  the whole document.
- Keep user-facing messages localized through the existing i18n layer. Commands,
  API wiring, logging, tests and runtime behavior are defined by current source.
  Trace the actual affected entry point and installed SDK/client wrapper; old SDK
  snippets or external documentation may not describe this fork.
- Inspect and test the changed behavior with relevant project checks. Run broader
  checks when integration scope or a demonstrated risk warrants them; do not require
  every quality command after every edit. Do not claim checks not run.
- Product documentation may be updated when the requested behavior or status changes.

## Preserve

- The bot is single-user by design. Do not introduce multi-user or topic-based
  orchestration unless explicitly requested.
- Preserve established secrets hygiene: never expose credentials, environment values,
  or private diagnostics in user-facing messages.
- Do not start an additional poller against an owner's token. Use the project's
  established runtime/serving procedure when runtime work is explicitly in scope.
- Preserve this copy's explicit local-commit policy: do not stage or commit unless
  the owner requests it. This is separate from push, deployment, schedule
  activation/migration and production-write authority; none is implied.
