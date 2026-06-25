# Stores

State management uses Svelte stores with persistence via storage adapter.

## Store Locations

All stores in `src/lib/stores/`:

| Store | File | Persistence Key | Purpose |
|-------|------|-----------------|---------|
| `userStateStore` | `user.ts` | `shelf_user_state` | User's title states |
| `userProfileStore` | `user.ts` | `shelf_user_profile` | Learned preferences for discovery selection |
| `shelvesStore` | `user.ts` | `shelf_shelves` | Ordered shelf lists |
| `snapshotsStore` | `user.ts` | `shelf_snapshots` | Session summaries |
| `interruptedSessionStore` | `user.ts` | `shelf_interrupted_session` | Tracks abandoned sessions for banner |
| `onlineSearchEnabledStore` | `user.ts` | `shelf_online_search_enabled` | Online search on/off state (user toggleable) |
| `hasAcceptedOnlineSearchDisclosureStore` | `user.ts` | `shelf_has_accepted_online_search_disclosure` | One-time flag: user accepted online search disclosure |
| `uiStateStore` | `ui.ts` | `shelf_ui_state` | UI state: dismissed elements, Greatest visibility, session counts, framing hint flags, `catalogExhaustedNotificationShown` (one-time catalog exhaustion message) |
| `ratingsStore` | `ratings.ts` | `shelf_ratings` | Glicko ratings per shelf-title |
| `memoryStore` | `memory.ts` | `shelf_memory` | Cooldown/fatigue queues, `smoothedBadRate` (discovery productivity EMA for discoveryYield calculation) |
| `titlesStore` | `titles.ts` | derived | Starter + custom titles |
| `customTitlesStore` | `titles.ts` | `shelf_custom_titles` | User-added titles |
| `sessionStore` | `session.ts` | none (ephemeral) | Active session state |
| `placementStore` | `placement.ts` | none (ephemeral) | Placement mini-run state |
| `toastStore` | `toast.ts` | none (ephemeral) | Unified toast notifications |

## Storage Adapter

All persistence goes through `src/lib/storage/`:

| File | Purpose |
|------|---------|
| `types.ts` | `StorageAdapter` interface |
| `web.ts` | `WebStorageAdapter` (localStorage impl) |
| `index.ts` | Singleton export + `createPersistedStore` helper |

The adapter provides:
- `get<T>(key)` / `set<T>(key, value)` / `delete(key)` — key-value ops
- `reset()` — wipe all canon state (history survives)
- `fullReset()` — wipe all state including history (used by import)
- `export()` — JSON blob of all canon state

No code outside `src/lib/storage/` should use localStorage directly.

For canonical backup/restore, see `docs/transfer.md`.

## Persistence

`createPersistedStore<T>()` at `src/lib/storage/index.ts` wraps `writable()` with storage adapter sync.

## titlesStore

Derived store combining:
- Catalog data via `src/lib/catalog/` (see `docs/catalog.md`)
- `customTitlesStore` (user additions)

See `src/lib/stores/titles.ts`.

## sessionStore

Ephemeral. Not persisted across page reloads. Thin wrapper around `src/lib/engine/`.

Exports:
- `startSession(shelfId?)` — compose plan via engine for target shelf, generate first prompt
- `submitResult(result)` — apply via engine, update stores with delta
- `undoResult()` — revert last result (single-step)
- `reset()` — clear active session
- `incrementSessionWatchlistCount()` — track watchlist additions during session
- `decrementSessionWatchlistCount()` — revert on undo

Store state includes `canUndo` for UI. Watchlist count is included in snapshot on session completion. All session logic lives in `src/lib/engine/` (see `docs/engine.md`).

## placementStore

Ephemeral. Lightweight store for placement mini-runs (3-5 comparisons to place a single title).

Exports:
- `start(titleId, shelfId?)` — create placement context, generate first comparison
- `submitResult(winnerId)` — apply comparison result, generate next or complete
- `cancel()` — abort placement mini-run
- `reset()` — clear state

Store state includes `progress`, `isComplete`, and `focusTitleId`. Placement logic in `src/lib/engine/placement.ts`.

## toastStore

Ephemeral. Unified toast system for all notifications.

Exports:
- `show({ message, onUndo?, duration? })` — display toast with optional undo callback
- `dismiss()` — clear current toast

Duration defaults to 5s with undo, 2.5s without. New toasts replace existing ones (no stacking). The `Toast.svelte` component reads from this store directly.
