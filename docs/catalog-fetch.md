# Catalog Fetch

Movie catalog data is fetched from Wikidata using two separate pipelines:

1. **Bundled catalog** (frontend) — Node.js script for offline discovery
2. **Server database** (backend) — Python module for online search

## Data Source

**Wikidata Query Service (WDQS)** — CC0 public domain, no API key required.

Both pipelines use the same source but serve different purposes:
- Bundled catalog: Small, ships with app, enables offline use
- Server database: Large (~100k films), powers online search

## Bundled Catalog (Frontend)

**Script**: `scripts/fetch-movies.js`

**Output**: `src/lib/catalog/data/movies.json`

**Run**: `npm run fetch-catalog`

See the script for implementation details. Key features:
- Stratified queries by era (recent, mid, classic) and country diversity
- Batch enrichment for genres/countries
- Normalization maps for canonical slugs
- Rate limiting and retry logic

## Server Database (Backend)

**Module**: `server/app/wikidata/`

**Script**: `server/scripts/seed_db.py`

**Run**:
```bash
cd server
uv run scripts/seed_db.py --drop              # Full fetch (~100k films)
uv run scripts/seed_db.py --drop --limit 1000 # Limited fetch for testing
```

### Tiered Fetch Strategy

The backend fetches ~100k films using tiered strata (see `FetchConfig` in `server/app/wikidata/fetcher.py`):

| Tier | Purpose | Strategy |
|------|---------|----------|
| A | Global popularity backbone | Top films by sitelinks |
| B | Country coverage | Top films per country (50+ countries) |
| C | Genre/format coverage | Documentary, animation, horror, silent, etc. |
| D | Recency buffer | Recent films with external IDs |

### Notability Floor

Every film must pass at least one criterion:
- Has IMDb ID, OR
- Has TMDB ID, OR
- Has Wikipedia sitelinks ≥ 3

This keeps the dataset "real" without long-tail noise.

### Aliases

Films include up to 10 alternate titles from Wikidata `skos:altLabel`. MongoDB text index covers both `name` and `aliases` fields.

### Output Schema

Matches `Movie` model at `server/app/models.py`:

- `_id` — Wikidata Q-ID
- `name`, `year`, `decade` — required fields
- `genres`, `countries` — normalized arrays
- `popularity` — 0-1 score from sitelinks
- `externalIds` — IMDb/TMDB IDs
- `aliases` — alternate titles for search

### Rate Limiting & Caching

Wikidata best practices (see `server/app/wikidata/client.py`):
- 1 request per second
- Exponential backoff retry
- 120s timeout (Wikidata can be slow; shorter timeouts cause excessive retries)
- Proper User-Agent header

**Resumable fetches**: Query results are cached in MongoDB (`fetch_queries`, `fetch_candidates`, `fetch_enriched` collections). If a fetch fails or is interrupted, re-running the script skips already-completed queries.

```bash
uv run scripts/seed_db.py --drop           # Resume from cache
uv run scripts/seed_db.py --drop-cache --drop  # Force full re-fetch
```

## Related

- Runtime catalog interface: `docs/catalog.md`
- Online search API: `docs/search-api.md`
