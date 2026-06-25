# Catalog

The catalog provides movie data to the app through an abstracted provider interface.

## Module Structure

All catalog code in `src/lib/catalog/`:

| File | Purpose |
|------|---------|
| `types.ts` | `CatalogProvider` interface, `CatalogTitle`, `SearchFilters` |
| `bundled-provider.ts` | `BundledCatalogProvider` (static JSON impl) |
| `provider.ts` | Singleton export |
| `index.ts` | Public API exports |
| `data/movies.json` | Bundled movie data |

## Provider Interface

Defined at `src/lib/catalog/types.ts`.

Methods:
- `search(query, filters?)` — text search with optional filters
- `getById(id)` / `getByIds(ids)` — lookup by ID
- `getRandom(filters?, count?)` — random selection for exploration
- `getAvailableFilters()` — available filter values (genres, countries, etc.)
- `getAllTitles()` — full catalog

All methods return `Promise` for future API compatibility.

## Title Schema

Defined at `src/lib/catalog/types.ts`. Fields:
- `id` — internal ID (e.g., `mov_001`)
- `name`, `year` — required
- `genres`, `countries`, `decade`, `moods` — exploration metadata
- `popularity` — 0-1 normalized score for discovery selection weighting
- `externalIds` — optional TMDB/IMDB references

The app-wide `Title` type at `src/lib/types.ts` extends this with optional metadata fields for custom titles.

## Search Filters

Defined at `src/lib/catalog/types.ts`:
- `genres`, `countries`, `decades`, `moods` — array filters (OR within, AND across)
- `excludeIds` — exclude specific titles
- `limit` — max results

## Usage

Import the singleton: `import { catalogProvider } from '$lib/catalog'`

The `titlesStore` at `src/lib/stores/titles.ts` merges catalog data with user-added custom titles.

## Online Search

When users search for movies not in the bundled catalog, the app calls our backend API. See `docs/search-api.md`.

Selected titles are added to `customTitlesStore` and become available for discovery and comparisons.

## Future

The provider interface is designed for swapping implementations. No code outside catalog module should depend on implementation details.
