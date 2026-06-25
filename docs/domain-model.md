# Domain Model

Core objects and their relationships. Types defined in `src/lib/types.ts`.

## Object Graph

```
Title ←── UserTitleState (per-user state for a title)
  │
  └──→ Shelf.orderedTitleIds (titles ranked on a shelf)

Session ──→ Prompt[] ──→ Result[] ──→ Snapshot
```

## Title
Identity only. No user state attached.
- `id`, `name`, `year`

## UserTitleState
User's relationship to a title.
- `titleId`, `state` (shelved/rejected_seen/rejected_unseen/watchlist/unrated), `lastTouchedAt`, `addedByUser`
- `watchlist` (optional boolean), `watchlistedAt` (optional timestamp)
- `note` (optional string, max 240 chars), `noteUpdatedAt` (optional timestamp)

## UserProfile
Learned preferences for personalized discovery selection.
- `shelfAddCounts` — feature key → count (positive signals from shelved titles, watchlist, A/B winners)
- `shelfRejectCounts` — feature key → count (negative signals from rejected_seen titles)
- `seenCounts`, `unseenCounts` — legacy fields, deprecated

Feature keys: `genre:X`, `country:X`, `decade:X`. See `docs/engine.md` for signal weights.

## ProfileDelta
Incremental update to UserProfile. Produced by discovery and A/B blocks.
- `shelfAdds` — feature keys to increment in shelfAddCounts
- `shelfRejects` — feature keys to increment in shelfRejectCounts
- `weight` — multiplier (default 1.0, use <1 for weaker signals like watchlist)

## Shelf
Ordered list owned by user.
- `id` ("favorites" | "greatest"), `name`, `orderedTitleIds[]`, `updatedAt`

Position in `orderedTitleIds` = rank. Lower index = higher rank.

## Session
A finite run of blocks (prompts). Each session targets a single shelf. Ends with a Snapshot.
- `id`, `kind`, `shelfId`, `prompts[]`, `results[]`, `startedAt`, `endedAt`

See `docs/engine.md` for session runner architecture and multi-shelf targeting.

## Prompt (Block)
A question presented to the user. Conceptually called "Block" in engine design.
- Discovery: `{ kind: "discovery", titleId }`
- A/B: `{ kind: "compare", leftId, rightId, shelfId }`

## Result
User's answer to a prompt.
- Discovery: `{ kind: "discovery", titleId, outcome }` where outcome is shelved/rejected_seen/watchlist/rejected_unseen
- Compare: `{ kind: "compare", winnerId, loserId, shelfId }`

## Snapshot
Post-session summary. Persisted for early-phase gating and session history.
- `sessionId`, `shelfId`, `createdAt`, `newTitleIds[]`, `moved[]`, `discoveryCount`, `comparisonsCount`, `watchlistCount` (optional)
- `top1Before`, `top1After` (optional) — title IDs at #1 before/after session
- `enteredTop10` (optional) — title IDs that entered top 10 during session
- `showCatalogExhaustedMessage` (optional) — flag for one-time catalog exhaustion notification (set when discoveryYield drops below threshold)
