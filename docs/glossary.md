# Glossary

Domain terms used throughout the codebase.

## Shelf
An ordered list of titles. The data structure holding title orderings. Users have two **lenses** (Favorites and Greatest) that provide different orderings of the same library. Once a title is shelved, it appears in both lenses at different positions. Shelves have computed states based on seen count and average RD:
- **Forming** — seenCount < 12 OR avgRD > 260
- **Settling** — seenCount >= 12 AND avgRD <= 260 (but not settled)
- **Settled** — seenCount >= 20 AND avgRD <= 160

Shelf metadata centralized in `src/lib/shelves.ts`. State computation in `src/lib/engine/shelf-state.ts`.

## Lens
A way of viewing your library. Favorites and Greatest are two lenses on the same set of shelved titles—each with its own ordering based on different criteria. Title state (shelved/watchlist/rejected) is global; only the ordering differs per lens.

## Favorites (Lens)
Primary lens representing "what you love." Always available. When it reaches SETTLED state, Greatest lens unlocks.

## Greatest (Lens)
Secondary lens representing "what you most respect." Locked until Favorites reaches SETTLED. Uses Favorites ordering as a pairing prior to bootstrap quickly. See `docs/engine.md` for pairing prior details.

## Title
A movie entity. Combination of starter universe (hardcoded) and user-added custom titles.

## Block
A prompt type used inside sessions. Each block has `generate(state) → prompt` and `apply(state, action) → delta` functions. v1 blocks: Discovery and A/B. Design allows new block types without rewriting the session runner. See `docs/engine.md`.

## Discovery (Block)
Classify one title into four outcomes: `shelved` | `rejected_seen` | `watchlist` | `rejected_unseen`. Captures shelf-fit intent, not just seen-likelihood.

## A/B (Block)
Choose between two shelved titles — "which belongs higher on your shelf?" Updates shelf ordering and Glicko ratings. Only includes shelved titles (Hard Rule #1).

## Framing Hint
One-time bottom sheet shown after a user's first A/B comparison on each shelf, explaining the decision approach. Presents shelf name as eyebrow, title ("How to think about [Shelf]"), body text, and the guiding question. Favorites: "If you could only keep one, which would you keep?" Greatest: "Which is the greater film?" Dismissed with "Continue" button, never shown again. See `src/lib/components/FramingHintModal.svelte`.

## Session
A finite run of blocks. App-guided in v1 — user sees single "Start session" CTA, app chooses block composition via heuristics. Ends with a Snapshot. See `docs/engine.md`.

## Placement Mini-Run
A short utility flow (3–5 A/B comparisons) to place or refine a single title on a shelf. Not a full session—no discovery, no snapshots. Triggered from Title Actions sheet. See `src/lib/engine/placement.ts`.

## Snapshot
Post-session artifact showing what changed: new titles added, positions moved, titles discovered. Displayed on home, not a separate destination.

## Anchor
The first title a new user picks to ground their shelf. Marked as seen, used to seed relevance.

## UserTitleState
Per-title state for a user: `shelved`, `rejected_seen`, `rejected_unseen`, `watchlist`, or `unrated` (untouched). May also include watchlist flag and quick thought note.

## Quick Thought
Optional single-line note (max 240 chars) attached to any movie. Editable from the movie actions sheet. Stored in `UserTitleState.note`. Exported/imported with user data. Not displayed in shelf UI—only visible in the actions sheet.

## Watchlist (code) / Saved (UI)
Optional per-title flag indicating user wants to watch a title. Set via discovery outcome. Stored in `UserTitleState.watchlist`. Exported/imported with user data. Note: The UI presents this as "Saved" or "Save for later" — the code uses "watchlist" for historical reasons.

## ShelfTitleStats
Per-shelf-per-title rating state: rating (Elo-style score), RD (rating deviation / uncertainty), matchesPlayed, lastComparedAt. See `src/lib/types.ts`.

## Rating Deviation (RD)
Uncertainty measure in Glicko-lite. High RD = uncertain placement, titles move more per comparison. Low RD = confident placement. See `docs/engine.md`.

## Glicko-lite
Simplified Glicko-style rating system for pairwise comparisons. Winner/loser ratings adjust based on expected outcome; K-factor scales by RD. See `src/lib/engine/glicko.ts`.

## Pair Cooldown
Prevents the same pair of titles from being compared again too soon. Tracked in EngineMemory.

## Title Fatigue
Prevents a single title from appearing in too many consecutive comparisons. Bounded queue per shelf.

## Discovery Cooldown
Prevents recently discovered titles from being asked again immediately. Bounded queue.

## Discovery Yield
Continuous metric (0-1) measuring catalog discovery potential. Combines unrated ratio with smoothed bad rate via `discoveryYield = (1 - smoothedBadRate) × sqrt(unratedRatio)`. Discovery block allocation scales continuously by this metric: high yield → more discovery blocks, low yield → fewer discovery blocks (asymptotic floor of 1). Replaces binary discovery-heavy/normal modes. See `docs/engine.md`.

## Smoothed Bad Rate
Exponential moving average (EMA with α=0.15) of discovery unproductivity. Each discovery result contributes 15%: 0 if "shelved", 1 otherwise. Starts at 0.5 (neutral). Persisted in `EngineMemory`. Used to compute discoveryYield. EMA provides persistent signal even with sparse discovery sessions—remembers ~20 samples worth of history.

## Conservative Discovery Mode
Discovery selection mode used during bootstrap phase (shelvedCount < 25). Applies popularity floor (0.35), clamps negative personalization, reduces personalization scale (0.25 vs 0.5), disables epsilon exploration. Prioritizes building usable shelved pool quickly over personalized exploration. See `docs/engine.md`.

## Lens Unlock
Greatest lens starts locked. Becomes eligible permanently when Favorites first reaches SETTLED state (one-way latch—does not re-lock if Favorites later regresses). When eligible, user sees a modal offering to "Try Greatest" or "Not now." If hidden, Greatest can be re-enabled in Settings. See `src/lib/engine/greatest-unlock.ts` and `src/lib/stores/ui.ts`.

## Confidence Push
A/B-only sessions to drive down avgRD when the shelved pool is large but uncertain. Enables "settled" state to actually be reachable. Includes maintenance discovery every 3rd session and urgency override when discovery is urgently needed. See `docs/engine.md`.

## Pairing Prior
When selecting A/B pairs for Greatest, Favorites rank ordering is used as a prior. Pairs are constrained to a neighborhood window to avoid extreme mismatches. See `docs/engine.md`.

## Top Bias
Once a shelf stabilizes, focus selection biases toward the top of the shelf. Ensures sessions feel like "refining my canon" rather than "sorting my database." Includes maintenance probability to prevent tail rot. See `docs/engine.md`.
