# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A movie ranking app. Users build personal "shelves" through short sessions of honest choices: discovery (shelved/rejected/watchlist) and pairwise comparisons. Local-first, no accounts, no social features.

For domain terms, see `docs/glossary.md`.

## Vision

**"Short sessions. Long taste."**

The app helps users build a durable personal canon through small, honest choices that compound over time. The shelf is the product—not a feed, not recommendations, not social validation.

**Design stance:**
- Calm ritual, not engagement loop. No streaks, no confetti, no "you ranked 50 movies!"
- Private by default. Data lives on-device. No accounts required.
- Arrival, not reward. Sessions end with "your shelf is a little clearer," not gamified dopamine.
- Posterless UI. Recognition comes from titles, not imagery.

**Explicit non-goals:** social features, star ratings, recommendations, infinite scroll, bulk imports.

## Hard Rules

1. **Discovery and A/B are separate** — A/B blocks only include shelved titles. No "I haven't seen this" escape hatch in A/B.
2. **Guided sessions first** — App chooses session composition via heuristics. User sees single "Start session" CTA.
3. **Early phase = frequent discovery** — Build a usable shelved pool before heavy A/B. Frame as "discovery," not setup work.
4. **Keep A/B sacred** — Should feel answerable almost every time. A/B is the truth engine for shelves; avoid ambiguity.
5. **Variation from sampling, not UI** — Sessions feel different via internal heuristics (shelf region, recency), not user-facing "session types."

## UX Contracts

- Home is Shelf-first; Snapshot appears as temporary overlay after sessions
- "Just watched" exists but is secondary, not core loop
- Calm tone: no gamification, no feed behavior, no "best" language

## Commands

### Frontend

```bash
npm run dev          # Dev server
npm run build        # Production build
npm run check        # TypeScript/Svelte checks
npm run lint         # Prettier + ESLint
npm run test:unit    # Vitest (browser via Playwright)
npm run test:e2e     # Playwright E2E
npm run fetch-catalog # Regenerate bundled movie catalog from Wikidata
npm run cap:sync     # Build + sync to iOS
npm run cap:open:ios # Open Xcode
```

Single test: `npx vitest run src/demo.spec.ts`

### Backend (server/)

```bash
cd server
uv sync                                              # Install dependencies
uv run uvicorn app.main:app --reload --port 8080     # Dev server
uv run scripts/seed_db.py --drop                     # Seed MongoDB from Wikidata
uv run scripts/seed_db.py --drop --limit 1000        # Quick test seed
```

Requires MongoDB running locally (default: `mongodb://localhost:27017/shelf`).

## Architecture

### Core Loop


```
┌──────────────┐      ┌──────────────┐      ┌─────────────┐
│  Component   │      │    Engine    │      │    Store    │
│ (Interaction)│────→ │ (Pure Logic) │────→ │ (State/IO)  │
└──────────────┘      └──────────────┘      └─────────────┘
       ^                      │                    │
       │                      │ (Prompt)           │ (Update)
       └──────────────────────┴────────────────────┘
```

Discovery → Compare → Shelf update → Snapshot. See `docs/session-loop.md`.


### State

Svelte stores with storage adapter persistence. See `docs/stores.md`.

### Domain Objects

Title, UserTitleState, Shelf, Session, Prompt, Result, Snapshot. See `docs/domain-model.md`.

### Catalog & Search

**Local catalog**: Bundled movie data for offline use and discovery. See `docs/catalog.md`.

**Online search**: Privacy-first API for finding movies not in local catalog. See `docs/search-api.md`.

**Catalog generation**: Wikidata fetch script populates both bundled JSON and server DB. See `docs/catalog-fetch.md`.

### Engine

Session runner, block modules, and heuristic composer. See `docs/engine.md`.

### Routes

- `/` — Home (shelf display or onboarding if no shelved items)
- `/session` — Active session
- `/shelf/[id]` — Shelf detail (see `docs/shelf-detail.md`)
- `/settings` — User settings

### Key Files

| Concern | Location |
|---------|----------|
| Types | `src/lib/types.ts` |
| Engine (pure logic) | `src/lib/engine/` |
| Catalog provider | `src/lib/catalog/` |
| API client (online search) | `src/lib/api/` |
| Storage adapter | `src/lib/storage/` |
| Import/Export | `src/lib/transfer/` |
| Session store (thin wrapper) | `src/lib/stores/session.ts` |
| Persistent stores | `src/lib/stores/user.ts` |
| UI state store | `src/lib/stores/ui.ts` |
| Titles store | `src/lib/stores/titles.ts` |
| UI components | `src/lib/components/` (see `docs/components.md`) |
| Theme | `src/app.css` |
| Haptics (native) | `src/lib/haptics.ts` |
| Share (native) | `src/lib/share.ts` |
| Capacitor config | `capacitor.config.ts` |
| **Backend API** | `server/app/` |
| Backend models | `server/app/models.py` |
| Wikidata fetcher | `server/app/wikidata/` |
| DB seeding | `server/scripts/seed_db.py` |

## iOS / Capacitor

The app ships as both a web PWA and native iOS app via Capacitor.

**Build workflow:**
1. `npm run build` — Build web assets to `build/`
2. `npm run cap:sync` — Copy to iOS project
3. `npm run cap:open:ios` — Open Xcode, build and run

**Native enhancements:**
- Haptic feedback on A/B and discovery taps (light impact) and session complete (success notification)
- Native share sheet for data export on iOS
- Safe area handling via `env(safe-area-inset-*)` for notch/Dynamic Island

**Platform detection:** `src/lib/haptics.ts` and `src/lib/share.ts` use `Capacitor.isNativePlatform()` to conditionally enable native features. On web, these are no-ops.

**What's gitignored:** The `ios/` directory is generated by Capacitor and gitignored. Regenerate with `npx cap add ios`.

## Conventions

- Svelte 5 runes: `$state`, `$derived`, `$effect`, `$props`
- Tailwind CSS v4 with custom theme tokens
- Posterless UI by default
- Custom CSS classes for branded elements (`.spine-mark`, `.paper-pill`) in `src/app.css`

## Documentation

Docs live in `docs/`. Conventions:

- **Reference, don't duplicate** — link between docs instead of repeating content
- **Reference code, don't embed** — point to file paths (e.g., `src/lib/foo.ts`), no code snippets that drift from source
- **No line numbers in references** — line numbers get stale as code changes. Reference functions, constants, or type names instead (e.g., "see `computeSessionLength()` in `composer.ts`")
- **No hardcoded values** — don't write "sessions are 20 prompts" when the value lives in code. Reference the source: "session length is adaptive (see `computeSessionLength()` in `composer.ts`)"
- **No runtime metrics** — nothing like "30 movies in catalog" that gets stale
- **Single-topic files** — each doc covers one concern
- **Backwards-compatible imports** — a schema change cannot mean old exports fail to import
