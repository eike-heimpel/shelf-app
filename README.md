# Shelf

**[Live demo](https://shelf-theta.vercel.app/)**

A movie ranking app built entirely through agentic coding.

Users build personal "shelves" through short sessions of honest choices: discovery (shelved/rejected/watchlist) and pairwise comparisons. Local-first, no accounts, no social features.

**"Short sessions. Long taste."**

## Built with AI agents

Every line of code in this repository was written by Claude Code. My role was product design, architecture direction, and quality control.

- **[CLAUDE.md](./CLAUDE.md)** — Agent instructions: architecture, hard rules, UX contracts, conventions.
- **[docs/](./docs/)** — Single-topic spec files the agent builds from.

## What it does

- **Discovery blocks**: "Have you seen this?" — classify titles as shelved, rejected, or watchlist
- **A/B comparison blocks**: Pick between two shelved titles to refine your ranking
- **Glicko-lite ratings**: Pairwise comparisons feed a simplified Glicko system that converges on your true ordering
- **Personalized discovery**: The engine learns your taste profile (genre, decade, language, country) to surface titles you're likely to have seen
- **Adaptive sessions**: Session composition adjusts based on shelf maturity, discovery yield, and rating uncertainty
- **Two lenses**: Favorites (always available) and Greatest (unlocks when Favorites stabilizes)
- **Shelf phases**: Forming → Settling → Settled, based on seen count and average rating deviation
- **Data portability**: Full JSON export/import with schema migration support
- **Posterless UI**: Recognition comes from titles, not imagery

## Tech stack

**Frontend**: SvelteKit, Svelte 5 (runes), TypeScript (strict), Tailwind CSS v4

**Backend**: Python, FastAPI, MongoDB, Motor (async)

**Native**: Capacitor (iOS), haptic feedback, native share sheet

**Testing**: Vitest (browser mode via Playwright)

## Architecture

```
┌──────────────┐      ┌──────────────┐      ┌─────────────┐
│  Component   │      │    Engine    │      │    Store    │
│ (Interaction)│────→ │ (Pure Logic) │────→ │ (State/IO)  │
└──────────────┘      └──────────────┘      └─────────────┘
       ^                      │                    │
       │                      │ (Prompt)           │ (Update)
       └──────────────────────┴────────────────────┘
```

The engine is pure functions — no side effects, no store access, fully deterministic with injected RNG. Stores handle persistence via a storage adapter pattern. Components are thin interaction layers.

Key boundaries:

| Concern                    | Location              |
| -------------------------- | --------------------- |
| Types                      | `src/lib/types.ts`    |
| Engine (pure logic)        | `src/lib/engine/`     |
| Stores (state/persistence) | `src/lib/stores/`     |
| Catalog provider           | `src/lib/catalog/`    |
| Backend API                | `server/app/`         |
| UI components              | `src/lib/components/` |

## Running locally

### Frontend

```bash
npm install
npm run dev
```

### Backend (optional — needed for online search)

Requires MongoDB running locally.

```bash
cd server
uv sync
uv run uvicorn app.main:app --reload --port 8080
```

### iOS

```bash
npm run build
npm run cap:sync
npm run cap:open:ios    # Opens Xcode
```

### Tests

```bash
npm run test:unit       # Vitest
npm run check           # TypeScript/Svelte checks
npm run lint            # Prettier + ESLint
```

## Documentation

All docs live in [`docs/`](./docs/):

| Doc                                         | Topic                                            |
| ------------------------------------------- | ------------------------------------------------ |
| [glossary.md](./docs/glossary.md)           | Domain terms                                     |
| [domain-model.md](./docs/domain-model.md)   | Core objects and relationships                   |
| [engine.md](./docs/engine.md)               | Session engine, selection, and rating algorithms |
| [session-loop.md](./docs/session-loop.md)   | User experience flow                             |
| [stores.md](./docs/stores.md)               | State management and persistence                 |
| [catalog.md](./docs/catalog.md)             | Movie data provider                              |
| [catalog-fetch.md](./docs/catalog-fetch.md) | Wikidata fetch pipeline                          |
| [search-api.md](./docs/search-api.md)       | Online search backend                            |
| [transfer.md](./docs/transfer.md)           | Data export/import                               |
| [shelf-detail.md](./docs/shelf-detail.md)   | Shelf browsing view                              |
| [components.md](./docs/components.md)       | UI component reference                           |

## License

All rights reserved. See [LICENSE](./LICENSE).
