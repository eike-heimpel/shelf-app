# Search API

Online movie search via a privacy-first backend. The frontend only talks to our server; no third-party APIs are called from the client.

## Privacy Guarantees

- **No query logging**: Server never stores or logs search queries
- **No user identifiers**: No accounts, no tracking, no cookies
- **Movies only**: Server stores movie metadata, nothing user-related
- **Access logs disabled**: Uvicorn access logging is turned off

## Architecture

```
┌─────────────┐      ┌─────────────┐      ┌─────────────┐
│   Client    │ ───→ │  FastAPI    │ ───→ │  MongoDB    │
│ (SvelteKit) │      │  (server/)  │      │  (movies)   │
└─────────────┘      └─────────────┘      └─────────────┘
```

- **Client**: `src/lib/api/client.ts` — `searchMovies(query)` function
- **Server**: `server/app/` — FastAPI with single `/search` endpoint
- **Database**: MongoDB with text index on movie names

## User Flow

1. User types in search overlay
2. Local bundled catalog is searched first (instant, offline)
3. If not found, user clicks "Search online"
4. First time only: disclosure modal explains privacy stance
5. API call to `/search?q=...`
6. Results displayed; user selects a title
7. Title added to `customTitlesStore` (local persistence)

## Frontend

### API Client

Module: `src/lib/api/`

- `searchMovies(query)` — calls server, returns `Title[]` or error
- 10-second timeout
- API base URL from `PUBLIC_API_URL` env var (defaults to localhost)

### Disclosure

On first "Search online" click, user sees a one-time modal:

> "Online search fetches results from our catalog service. We don't store your searches. Your shelf stays on this device."

Acceptance persisted in `onlineSearchDisclosureStore`.

### Error Handling

If server unreachable:

> "Online search is unavailable. You may be offline, or the server isn't reachable."

Manual add is always available as fallback.

## Backend

### Stack

- **FastAPI** — async Python web framework
- **Motor** — async MongoDB driver
- **uv** — Python package manager

### Endpoints

`GET /search?q=<query>`

- Text search on `name` and `aliases` fields
- Results ranked by combined score: text relevance × popularity boost
- Returns `{ results: Movie[] }` (see `search.py` for current limit)
- No query parameter logging

`GET /health`

- Returns `{ status: "ok" }`

### Database

Collection: `movies`

Schema matches `CatalogTitle`:

```json
{
  "_id": "Q24871",
  "name": "Avatar",
  "year": 2009,
  "genres": ["action", "adventure", "sci-fi"],
  "countries": ["US"],
  "decade": "2000s",
  "popularity": 0.974,
  "externalIds": { "imdb": "tt0499549", "tmdb": 19995 },
  "aliases": ["Avatar 3D", "Avatar: An IMAX 3D Experience"]
}
```

Text index on `name` and `aliases` fields for search, with `name` weighted higher than `aliases` (see `seed_db.py` for weights). Aliases come from Wikidata `skos:altLabel` and include localized titles, AKAs, and alternate spellings.

### Seeding

Script: `server/scripts/seed_db.py`

Fetches movie data directly from Wikidata and inserts into MongoDB. See `docs/catalog-fetch.md` for the tiered fetch strategy.

```bash
cd server
uv run scripts/seed_db.py --drop              # Full fetch from Wikidata
uv run scripts/seed_db.py --drop --limit 1000 # Limited fetch for testing
```

## Deployment

### Backend (Fly.io)

Config: `server/fly.toml`

```bash
cd server
fly launch              # First time
fly secrets set MONGO_URI="mongodb+srv://..."
fly deploy
```

### Frontend (Vercel)

Set environment variable:

```
PUBLIC_API_URL=https://shelf-api.fly.dev
```

## Local Development

```bash
# Terminal 1: MongoDB
docker run -p 27017:27017 mongo:7

# Terminal 2: Seed database
cd server && uv run scripts/seed_db.py

# Terminal 3: Backend
cd server && uv run uvicorn app.main:app --reload --port 8080

# Terminal 4: Frontend
npm run dev
```

## Related

- Local catalog: `docs/catalog.md`
- Catalog generation: `docs/catalog-fetch.md`
