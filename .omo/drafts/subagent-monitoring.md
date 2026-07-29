---
slug: subagent-monitoring
status: awaiting-approval
intent: clear
approach: Add inline keyboard navigation row to pinned message for switching between parent and subagent views
---

# Draft: subagent-monitoring

## Components (topology ledger)
| id | outcome | status | evidence path |
|---|---|---|---|
| SubagentFocusManager | Tracks which subagent (or parent) is currently "focused" | active | `src/app/managers/summary-aggregation-manager.ts` — already has subagent tracking; new manager needed |
| PinnedMessage navigation row | Inline keyboard row with ◀/▶ buttons when subagents exist | active | `src/bot/pinned/pinned-message-manager.ts` — `formatMessage()` + new `buildSubagentNavKeyboard()` |
| SubagentNavigation callback handler | Handles `subagent:nav:left`/`right` callbacks | active | `src/bot/callbacks/callback-router.ts` — new handler wired in |
| View switching in EventSubscription | Focused subagent changes which events/cards are shown | active | `src/bot/services/event-subscription-service.ts` — `onSubagent` handler uses `focusedSessionId` |
| Keyboard update on focus change | Reply keyboard updates name in nav indicator | deferred | Might add "Subagent 2/4" label to reply keyboard; low priority |

## Open assumptions (announced defaults)
| assumption | adopted default | rationale | reversible? |
|---|---|---|---|
| Navigation goes in pinned message inline keyboard | Inline keyboard > Reply Keyboard for callback-driven nav | Callback data is clean, no text-message interception needed | Yes — can move to Reply Keyboard later |
| Navigation list = [parent, subagent1, subagent2, ..., subagentN] | Linear ordered list; ◀ cycles backward, ▶ cycles forward | Matches user's "left/right" mental model | Yes — can add direct subagent selection |
| Focused view shows only that agent's info | When a subagent is focused, pinned msg and cards show only that subagent | "Switching chats" implies exclusive view | Yes — can show context of others |
| "Focused" ≠ "selected session" | Focus is a view-only concept; doesn't change `currentSessionId` or affect where prompts go | Separates viewing from working — crucial UX distinction | Yes — but would be breaking change |

## Findings (cited - path:lines)
- **Subagent state tracking**: `summaryAggregator` tracks subagents via `subagentStates: Map<cardId, SubagentState>`, `subagentOrder: string[]`, `subagentCardIdBySessionId: Map<sessionId, cardId>` — `src/app/managers/summary-aggregation-manager.ts:272-274`
- **Subagent stats in pinned msg**: `pinnedMessageManager.updateSubagentStats(subagents)` renders all — `src/bot/services/event-subscription-service.ts:707`
- **Subagent cards in chat**: `renderSubagentCards()` → `toolCallStreamer.replaceByPrefix(sessionId, "🧩")` — `src/bot/services/event-subscription-service.ts:769-783`
- **Callback routing pattern**: sequential chain-of-responsibility in `callback-router.ts:40-137`; each handler checks `ctx.callbackQuery.data` prefix and returns `boolean`
- **Callback data format**: handlers use prefixes like `session:`, `agent:`, `model:` — `src/bot/callbacks/`
- **SSE connection is per-project, not per-session**: single connection delivers all events; routing is by `currentSessionId` filter + `trackedSessionParents` map — `src/opencode/events.ts:206-219`, `src/app/managers/summary-aggregation-manager.ts:533-535`
- **Pinned message update method**: `pinnedMessageManager` has `updatePinnedMessage()` with throttling — `src/bot/pinned/pinned-message-manager.ts`
- **Reply Keyboard layout**: 2-row keyboard: [agent][context] / [model][variant] — `src/bot/keyboards/main-reply-keyboard.ts:58-62`

## Decisions (with rationale)
1. **Use inline keyboard in pinned message** — Reply Keyboard sends text messages (fragile for navigation). Inline keyboard uses callback data (clean routing). The pinned message is already a live status display; adding controls there is natural.
2. **Create SubagentFocusManager** — Separate concern from summaryAggregator. Tracks `focusedSessionId` (null = parent). Methods: `focusParent()`, `focusNext()`, `focusPrevious()`, `getFocused()`. Fires callbacks on change.
3. **Navigation model: linear cycling** — [parent, subagent1, ..., subagentN]. ◀ goes previous, ▶ goes next. Wraps around. Pinned message shows "Parent" or "Subagent: {description}".
4. **View scope = exclusive** — When focused on a subagent, the 🧩 cards show only that subagent. When focused on parent, show all (current behavior).
5. **No session-level changes** — Focus doesn't change `currentSessionId`. Prompts still go to parent session. Focus is view-only.

## Scope IN
- SubagentFocusManager with focus tracking + event emission
- Navigation inline keyboard in pinned message (◀/▶ buttons)
- Callback handler for `subagent:nav:left` / `subagent:nav:right`
- Modify event-subscription.ts `onSubagent` to filter by focused session
- Wire into callback-router.ts

## Scope OUT (Must NOT have)
- Sending prompts to subagents (focus is view-only)
- Forking subagent sessions
- Changing Reply Keyboard layout
- Direct subagent selection by name (cycling only for v1)
- Subagent event history persistence

## Open questions
- What should the focused view look like? Just filtered cards, or something more (like showing subagent's tool calls individually)?
- Should the pinned message indicator update during subagent navigation, or only the 🧩 cards message?

## Approval gate
status: awaiting-approval
