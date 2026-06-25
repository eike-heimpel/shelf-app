# Session Loop

How sessions generate prompts and update state.

**Scope**: This doc covers the *user experience flow* and *store application* logic. For the internal engine algorithms, see `docs/engine.md`.

## Flow

1. User starts session → `sessionStore.startSession()` creates Session
2. `generateNextPrompt()` returns a Prompt (discovery or compare)
3. User responds → `sessionStore.submitResult()` applies Result
4. Result updates persistent stores immediately
5. Repeat until session length reached or no valid prompts remain
6. Session ends → Snapshot generated → user lands on home

Implementation: `src/lib/stores/session.ts`

## Prompt Generation

Sessions follow a 2-phase structure composed by the engine (see `src/lib/engine/composer.ts`):

1. **Discovery phase** — batch of discovery prompts first
2. **A/B phase** — batch of comparisons second
3. **Micro top-up** — optional discovery prompts if shelved pool is thin

Phase sizes adapt to user progress (early users get more discovery, established users get more A/B). See `docs/engine.md` for composer details.

## Result Application

See `applyDeltaToStores()` at `src/lib/stores/session.ts`.

- **Discovery result**: updates `userStateStore` with new state (shelved, rejected_seen, watchlist, or rejected_unseen)
- **Compare result**: reorders `shelvesStore` (winner moves above loser)

## Session Completion

Sessions end when:
- Session length reached (adaptive, see `computeSessionLength()` in `composer.ts`)
- No valid prompts can be generated

On completion, `generateSnapshot()` creates a Snapshot and appends to `snapshotsStore`.

## Interrupted Sessions

If a user abandons a session (navigates away, closes browser):
- All submitted results are already persisted (applied immediately)
- No snapshot is generated
- `interruptedSessionStore` retains a flag set at session start

When the user returns to home, `InterruptedSessionBanner` shows a reassurance message ("your choices still count") and clears the flag. The banner shows once per interruption.
