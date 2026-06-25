# Engine

The session engine runs prompts and updates canon state. Pure functions, no store dependencies.

**Scope**: This doc covers the *internal mechanisms* and algorithms. For the user experience flow/store interactions, see `docs/session-loop.md`.

Implementation: `src/lib/engine/`

## Module Structure

| File | Purpose |
|------|---------|
| `types.ts` | EngineState, StateDelta, SessionPlan, block types, helper functions |
| `config.ts` | EngineConfig with all tunable parameters |
| `glicko.ts` | Glicko-lite rating functions |
| `shelf-state.ts` | Shelf state computation (forming/settling/settled) |
| `blocks/discovery.ts` | Discovery block generate/apply |
| `blocks/ab.ts` | A/B block generate/apply |
| `selection/discovery-selector.ts` | P_shelf distribution for discovery title selection |
| `selection/focus-selector.ts` | P_pick distribution for A/B focus title |
| `selection/opponent-selector.ts` | Pair utility for A/B opponent selection |
| `selection/greatest-bootstrap.ts` | Greatest boot phase logic (contender band, challenger injection) |
| `features.ts` | Feature extraction for personalized discovery selection |
| `placement.ts` | Focused comparison generation for placement mini-runs |
| `composer.ts` | Decides session block mix |
| `discovery-yield.ts` | Discovery yield metric (catalog exhaustion detection) |
| `runner.ts` | Executes blocks, creates snapshots |
| `session-selector.ts` | Auto-selects target shelf for sessions |
| `greatest-unlock.ts` | Greatest shelf unlock condition |
| `index.ts` | Public API exports |

## Architecture

```
┌─────────────────┐     ┌──────────────┐     ┌─────────────┐
│ Session Runner  │────→│ Block Module │────→│ State Delta │
│ (orchestrates)  │     │ (generates)  │     │ (applied)   │
└─────────────────┘     └──────────────┘     └─────────────┘
        │
        ▼
┌─────────────────┐
│ Heuristic       │
│ Composer        │
│ (decides mix)   │
└─────────────────┘
```

## Randomness

The engine relies on injected randomness for both production variability and deterministic testing.

- **Production**: Uses `SystemRNG` (wraps `Math.random()`).
- **Testing**: Uses `SeededRNG` (LCG algorithm) for reproducible sessions.

All engine components (blocks, selectors, composer) accept a `RandomGenerator` interface rather than calling global `Math.random` directly.

## Session Runner

Generic runner that executes a sequence of blocks.

- **Input:** current canon state + catalog access
- **Output:** updated canon state + snapshot delta
- Supports different block types and session lengths without changing UI

## Block Modules

Each block type defines two pure functions:

- `generate(state) → prompt` — creates the next prompt from current state
- `apply(state, action) → stateDelta` — processes user response into state change

v1 block types:
- **Discovery** — classify one title → shelved | rejected_seen | watchlist | rejected_unseen
- **A/B** — choose between two titles → updates shelf order and Glicko ratings

Design allows adding new block types without rewriting the runner.

## Selection Algorithms

Selection modules in `src/lib/engine/selection/` implement the candidate selection logic:

- **Discovery selector** — P_shelf distribution combines popularity prior with learned personalization bias (genre, country, decade), excludes discovery cooldown, samples from top-N with epsilon exploration
- **Focus selector** — P_pick distribution prioritizes high-RD (uncertain) and not-recently-compared titles; applies top bias once shelf stabilizes (see `src/lib/engine/selection/focus-selector.ts`)
- **Opponent selector** — Pair utility scores candidates by closeness + uncertainty, uses progressive widening fallback (strict → widened window → anchors → exhausted)

### Top Bias for Focus Selection

Once a shelf stabilizes (avgRD below threshold), focus selection biases toward the top of the shelf. This ensures sessions feel like "refining my canon" rather than "sorting my database."

- **Plateau**: Top K ranks have equal priority (no bias within this zone)
- **Decay**: Ranks beyond K get exponentially decreasing priority
- **Maintenance**: Small probability of unbiased pick to prevent tail rot

Configuration in `src/lib/engine/config.ts` (ABFocusConfig). Implementation in `topBiasPriority()` in `src/lib/engine/selection/focus-selector.ts`.

### Personalized Discovery Selection

Discovery selection learns user preferences from multiple signals. Feature keys extracted: `genre:X`, `country:X`, `decade:X`.

**Signal sources and weights** (see `computeProfileDelta()` and `computeAbWinnerDelta()` in `src/lib/engine/features.ts`):

| Signal | Weight | When |
|--------|--------|------|
| shelved | 1.0 | Discovery: user shelved the title |
| rejected_seen | 1.0 | Discovery: user watched but didn't shelf |
| watchlist | 0.3 | Discovery: user wants to watch (anticipatory interest) |
| A/B winner | 0.3 | Compare: user preferred this title |
| rejected_unseen | 0 | No signal (could be unfamiliarity, not dislike) |

Signals update `shelfAddCounts` (positive) or `shelfRejectCounts` (negative) per feature key.

Scoring: `P_shelf(t) = w_pop × popularity + w_pers × Σ(pref(f) - 0.5)` where `pref(f) = (add + s) / (add + reject + 2s)`

Configuration in `src/lib/engine/config.ts` (DiscoveryConfig). Weights defined in `src/lib/engine/features.ts`.

### Conservative Discovery Mode

During the bootstrap phase (`shelvedCount < 25`), discovery selection uses **conservative mode** to prioritize building a usable shelved pool quickly:

- **Popularity floor**: Titles below `popularityFloorEarly` (0.35) are boosted to that floor to avoid showing obscure titles
- **Clamped personalization**: Negative personalization bias is limited to prevent niche titles from being suppressed too aggressively early on
- **Reduced personalization scale**: `personalizationScaleEarly` (0.25) vs normal (0.5) to rely more on global popularity
- **No epsilon exploration**: Disabled entirely in conservative mode to avoid random obscure picks

**Reasoning**: Early users need to build a critical mass of shelved titles before personalization can be effective. Conservative mode trades exploration for reliability—better to show popular titles the user has likely seen than to gamble on niche picks that waste discovery prompts.

See `selectDiscoveryTitle()` in `src/lib/engine/selection/discovery-selector.ts` and `computeIsDiscoveryConservative()` in `src/lib/engine/composer.ts`.

### Cooldown Relaxation

When the candidate pool after cooldown filtering drops below 5 titles, cooldown is relaxed to prevent the selector from returning null. This ensures discovery can continue even in small catalogs or after heavy use.

## Glicko-lite Rating System

Rating updates in `src/lib/engine/glicko.ts` implement a simplified Glicko-style system.

See `src/lib/engine/glicko.ts` for the mathematical implementation of:
- Expected score (Elo-based)
- K-factor scaling by RD (uncertainty)
- Rating deviation (RD) updates

Configuration in `src/lib/engine/config.ts` exposes all tunable parameters.

## Heuristic Composer

Decides session composition using a 2-phase structure (see `src/lib/engine/composer.ts`):

1. **Discovery phase** (first) — build/refresh the shelved pool
2. **A/B phase** (main) — meaningful comparisons using shelved titles only
3. **Micro discovery top-up** (optional) — appended only if shelved pool is thin

Constraints:
- A/B candidates are shelved titles only (per Hard Rule #1)
- Once in A/B phase, no bouncing back to discovery unless pool is thin
- Phase sizes have light randomness for variety

### Adaptive Session Length

Session length scales with the user's shelved pool to prevent overwhelming new users with A/B rounds. Early users get shorter sessions (fewer A/B rounds), scaling up as they build their pool.

See `computeSessionLength()` in `src/lib/engine/composer.ts` for the formula and constants.

### Session Phases

See `src/lib/engine/composer.ts` for current phase thresholds.

- **Bootstrap phase** (shelvedCount < 12): Pure discovery until threshold reached, then short A/B taste (up to 5).
- **Early phase** (12 ≤ shelvedCount < 25): Bootstrap scaling factor applied to discovery blocks, A/B capped at 2.
- **Normal phase** (shelvedCount ≥ 25): Discovery blocks scale continuously by discoveryYield, A/B fills remainder.
- **Confidence push:** A/B-only sessions when user has enough titles but high RD.

No user-facing "session types" — variation comes from title sampling, not structure switching.

### Discovery Yield: Continuous Catalog Exhaustion Scaling

**Problem**: Binary discovery-heavy/normal modes created jarring transitions. Users who exhausted the catalog still got fixed discovery allocation. Adding titles didn't smoothly increase discovery blocks.

**Solution**: Replace binary modes with a continuous `discoveryYield` metric (0-1) that measures catalog discovery potential:

```
discoveryYield = (1 - smoothedBadRate) × sqrt(unratedRatio)
```

Where:
- `unratedRatio = unratedCount / catalogSize` — what fraction of catalog remains unexplored
- `smoothedBadRate` — exponential moving average of discovery unproductivity (EMA with α=0.15)
- `sqrt()` — provides smooth decay curve (e.g., 25% catalog → 50% yield, not 25%)

**Discovery block allocation scales continuously**:
```
discoveryBlocks = ceil(maxDiscoveryBlocks × discoveryYield)
```

With bootstrap override: when `shelvedCount < 25`, ignore discoveryYield and use bootstrap scaling factor instead to force minimum discovery.

**Design rationale**:

1. **Smooth scaling**: As catalog exhausts, discovery blocks decrease gradually (not abruptly). Adding titles immediately increases discovery allocation.

2. **EMA for memory**: Moving average (not fixed window) gives persistent signal even with sparse discovery sessions. Each discovery result contributes 15%; system remembers ~20 samples worth of history.

3. **Square root damping**: Linear decay would be too aggressive. At 25% catalog remaining, `sqrt(0.25) = 0.5` means 50% discovery allocation, not 25%. Keeps discovery viable longer.

4. **Two factors, not one**: Both "how much catalog remains" AND "how productive is discovery" matter. A user who's rated 90% of catalog but discovery is still productive (high shelved rate) should get more discovery than one with 50% catalog but discovery yields mostly rejected.

5. **Bootstrap isolation**: Early users (`shelvedCount < 25`) bypass discoveryYield entirely. They're in "build initial pool" mode where exhaustion isn't relevant yet. Bootstrap scaling factor (`max(0.6, 1 - shelvedCount/40)`) ensures aggressive discovery regardless of yield.

6. **Asymptotic floor**: discoveryYield approaches zero but never reaches it (minimum 1 discovery block enforced). Discovery never completely stops—just becomes rare.

**Implementation**:

- `computeDiscoveryYield()` in `src/lib/engine/discovery-yield.ts` calculates the metric
- `updateSmoothedBadRate()` updates EMA after each discovery result (in `discovery.ts` block apply)
- `computeDiscoveryBlockCount()` in `src/lib/engine/composer.ts` scales blocks by yield
- `smoothedBadRate` persisted in `EngineMemory` (starts at 0.5 = neutral)

**Notification**: When discoveryYield drops below 0.15 for the first time after a Favorites session, a one-time calm message appears: "You've explored most of what you're likely to have seen. Sessions will focus more on refining your shelf." Flag persisted in `UIState.catalogExhaustedNotificationShown`.

### Confidence Push

Enables "settled" state to be reachable by skipping discovery when the shelved pool is large but uncertain.

Triggers when all conditions are true for Favorites shelf:
- shelvedCount >= 20
- avgRD > 160 (not yet settled)
- recentUnproductiveRate < 0.6 (discovery isn't urgently needed)

Guardrails:
- **Maintenance cadence:** Every 3rd session includes a small discovery phase (2-4 blocks)
- **Urgency override:** High unproductive rate (>= 0.6) forces discovery inclusion

See the confidence push logic in `composeSession()` in `src/lib/engine/composer.ts`.

### Session Modes

Beyond the standard guided session, the composer supports special modes via `SessionStartOptions`:

- **Discovery only** (`discoveryOnly: true`) — Session contains only discovery prompts, no A/B comparisons. Used when user wants to expand their shelved pool without ranking. Triggered from `SessionChooserSheet`.

- **Band-restricted** (`bandRestricted: { bandStart, bandEnd }`) — A/B-only session constrained to titles within a shelf band (e.g., positions 0-25 for "Refine top 25"). No discovery phase. Used for targeted refinement of a shelf region. Triggered from `SessionChooserSheet`.

Types defined in `src/lib/types.ts` (`SessionStartOptions`). Implementation in `composeSession()` in `src/lib/engine/composer.ts`.

## Multi-Shelf Targeting

Sessions target a single shelf. All A/B comparisons within a session update that shelf's ordering.

### Session Auto-Selection

When multiple shelves are unlocked, `src/lib/engine/session-selector.ts` chooses which shelf to target:
- Needs-based scoring: shelves with higher avgRD (less confident) or fewer recent comparisons get priority
- Guardrail: Greatest never auto-selected twice in a row
- User can override via "Choose session..." UI

### Greatest Shelf Unlock

Greatest shelf unlocks when Favorites reaches SETTLED state. See `src/lib/engine/greatest-unlock.ts`.

### Greatest Bootstrap

Greatest uses a comparison-count-based boot phase (see `isGreatestBootPhase()` in `src/lib/engine/selection/greatest-bootstrap.ts`):

- **Boot phase**: A/B-only sessions (no discovery blocks) until threshold comparisons
- **Post-boot**: Normal session composition with discovery (same as Favorites)

During boot phase, candidates come from a **contender band** (top ranks of Favorites):
- **Early boot**: Band = Favorites top 25
- **After threshold**: Band expands to Favorites top 50

Focus selection within the band uses rank-weighted sampling (`1/sqrt(r)`) to bias toward top ranks while keeping mid-ranks visible.

**Challenger injection** (see `selectChallenger()` in `src/lib/engine/selection/greatest-bootstrap.ts`):
- Small percentage of boot comparisons include a "challenger" from outside the band
- Challengers weighted toward ranks just outside the band
- Paired against middle/bottom of the in-band titles (avoids always vs #1)

Configuration in `src/lib/engine/config.ts` (`GreatestBootstrapConfig`).

### Greatest Pairing Prior

When selecting A/B pairs for Greatest, the Favorites ordering is used as a prior to avoid extreme mismatches. See `src/lib/engine/selection/opponent-selector.ts`:
- **Neighborhood sampling**: pairs must be within W ranks on Favorites (W=25 early, W=50 later)
- **Fallback ladder**: W → 100 → any pair
- **No extreme early**: top-10 vs bottom-quartile blocked in first 2 sessions
- **Exploration**: every 5th prompt allows expanded window

### Shelf Configuration

Shelf metadata (names, descriptions) centralized in `src/lib/shelves.ts`.

## Helper Functions

`src/lib/engine/types.ts` exports utility functions used across the engine:

| Function | Purpose |
|----------|---------|
| `emptyDelta()` | Create empty StateDelta |
| `getShelvedTitleIds(state)` | Extract IDs of shelved titles from EngineState |
| `getUnratedTitleIds(state)` | Extract IDs of unrated titles from EngineState |
| `buildCatalogMap(titles)` | Convert Title[] to Map<string, CatalogTitle> with defaults |

## Data States

| State | Description |
|-------|-------------|
| Title state | `shelved` / `rejected_seen` / `rejected_unseen` / `watchlist` / `unrated` |
| Shelf order | Ordered list of title IDs |
| ShelfTitleStats | Rating, RD, matchesPlayed per shelf-title |
| EngineMemory | Pair cooldown, title fatigue, discovery cooldown queues |
| Snapshot | `newIds[]`, `moved[]`, `discoveryCount` |

## Design Goals

- **Pure functions** — no store dependencies, testable in isolation
- **Deterministic** — logic is fully deterministic when provided with a seeded RNG
- **Injected RNG** — randomness is an external dependency, allowing full replayability
- **Extensible** — new blocks plug in without runner changes
