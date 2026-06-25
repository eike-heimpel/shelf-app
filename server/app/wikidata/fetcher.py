"""
Main orchestrator for fetching movie data from Wikidata.

Implements a tiered pipeline for ~100k movies:
- Tier A: Global popularity backbone (~30k)
- Tier B: Country coverage (~50k across 50-70 countries)
- Tier C: Genre/format coverage (~15k)
- Tier D: Recency buffer (~5k, last 5 years)

All films must pass notability floor: IMDb ID OR TMDB ID OR sitelinks >= 3.
"""

import math
import time
from dataclasses import dataclass, field
from typing import AsyncIterator

from rich.console import Console
from rich.panel import Panel
from rich.progress import Progress, SpinnerColumn, TextColumn, BarColumn, TaskProgressColumn, TimeElapsedColumn

from .cache import FetchCache
from .client import ClientConfig, WikidataClient
from .normalize import get_decade, normalize_country, normalize_genre
from .queries import build_candidate_query, build_enrichment_query, build_genre_query
from .types import EnrichedMovie, ExternalIds, RawMovie

console = Console()

# Minimum sitelinks for films without external IDs
MIN_SITELINKS_WITHOUT_EXTERNAL_ID = 3


@dataclass
class CountryStratum:
    """Configuration for country-specific queries."""

    country: str
    wd_id: str
    limit: int


@dataclass
class GenreStratum:
    """Configuration for genre-specific queries."""

    genre: str
    wd_id: str
    limit: int
    exclude_countries: list[str] = field(default_factory=list)


@dataclass
class FetchConfig:
    """
    Configuration for the Wikidata fetcher.

    Default config targets ~100k movies via tiered strata.
    """

    # Tier A: Global popularity backbone (~30k)
    # Top films globally by sitelinks
    tier_a_limit: int = 30000

    # Tier B: Country coverage (~50k total)
    # Per-country limits vary by country size
    country_strata: list[CountryStratum] = field(default_factory=lambda: [
        # Large film industries (2000 each)
        CountryStratum("United States", "Q30", 2000),
        CountryStratum("India", "Q668", 2000),
        # Major film industries (1500 each)
        CountryStratum("United Kingdom", "Q145", 1500),
        CountryStratum("France", "Q142", 1500),
        CountryStratum("Japan", "Q17", 1500),
        CountryStratum("Germany", "Q183", 1500),
        CountryStratum("Italy", "Q38", 1500),
        CountryStratum("China", "Q148", 1500),
        # Strong film industries (1000 each)
        CountryStratum("South Korea", "Q884", 1000),
        CountryStratum("Spain", "Q29", 1000),
        CountryStratum("Canada", "Q16", 1000),
        CountryStratum("Australia", "Q408", 1000),
        CountryStratum("Russia", "Q159", 1000),
        CountryStratum("Brazil", "Q155", 1000),
        CountryStratum("Mexico", "Q96", 1000),
        # Medium film industries (750 each)
        CountryStratum("Hong Kong", "Q8646", 750),
        CountryStratum("Sweden", "Q34", 750),
        CountryStratum("Poland", "Q36", 750),
        CountryStratum("Netherlands", "Q55", 750),
        CountryStratum("Belgium", "Q31", 750),
        CountryStratum("Argentina", "Q414", 750),
        CountryStratum("Denmark", "Q35", 750),
        CountryStratum("Austria", "Q40", 750),
        CountryStratum("Switzerland", "Q39", 750),
        CountryStratum("Norway", "Q20", 750),
        CountryStratum("Finland", "Q33", 750),
        CountryStratum("Turkey", "Q43", 750),
        CountryStratum("Iran", "Q794", 750),
        CountryStratum("Taiwan", "Q865", 750),
        CountryStratum("Thailand", "Q869", 750),
        # Smaller but notable (500 each)
        CountryStratum("Czech Republic", "Q213", 500),
        CountryStratum("Hungary", "Q28", 500),
        CountryStratum("Greece", "Q41", 500),
        CountryStratum("Portugal", "Q45", 500),
        CountryStratum("Ireland", "Q27", 500),
        CountryStratum("New Zealand", "Q664", 500),
        CountryStratum("South Africa", "Q258", 500),
        CountryStratum("Israel", "Q801", 500),
        CountryStratum("Egypt", "Q79", 500),
        CountryStratum("Nigeria", "Q1033", 500),
        CountryStratum("Philippines", "Q928", 500),
        CountryStratum("Indonesia", "Q252", 500),
        CountryStratum("Vietnam", "Q881", 500),
        CountryStratum("Malaysia", "Q833", 500),
        CountryStratum("Singapore", "Q334", 500),
        CountryStratum("Pakistan", "Q843", 500),
        CountryStratum("Bangladesh", "Q902", 500),
        CountryStratum("Romania", "Q218", 500),
        CountryStratum("Ukraine", "Q212", 500),
        CountryStratum("Colombia", "Q739", 500),
        CountryStratum("Chile", "Q298", 500),
        CountryStratum("Peru", "Q419", 500),
        CountryStratum("Venezuela", "Q717", 500),
        CountryStratum("Cuba", "Q241", 500),
        # Historical/legacy (500 each)
        CountryStratum("Soviet Union", "Q15180", 500),
        CountryStratum("West Germany", "Q183", 500),  # maps to DE
        CountryStratum("Yugoslavia", "Q36704", 500),
        CountryStratum("Czechoslovakia", "Q33946", 500),
    ])

    # Tier C: Genre/format coverage (~15k total)
    genre_strata: list[GenreStratum] = field(default_factory=lambda: [
        GenreStratum("Documentary", "Q93204", 3000),
        GenreStratum("Animation", "Q202866", 2500),
        GenreStratum("Horror", "Q200092", 2000),
        GenreStratum("Short film", "Q24862", 2000),
        GenreStratum("Silent film", "Q226730", 1500),
        GenreStratum("Musical", "Q842256", 1500),
        GenreStratum("Western", "Q172980", 1000),
        GenreStratum("Film noir", "Q186472", 1000),
        GenreStratum("Experimental film", "Q1194038", 500),
    ])

    # Tier D: Recency buffer (~5k)
    # Recent films (last 5 years) that may not have huge sitelinks yet
    # Requires external ID (IMDb or TMDB), lower sitelinks threshold
    tier_d_limit: int = 5000
    tier_d_recent_years: int = 5

    # Processing
    batch_size: int = 200
    language: str = "en"


class WikidataFetcher:
    """
    Fetches movie data from Wikidata with rate limiting and batch processing.

    Usage:
        async with WikidataFetcher() as fetcher:
            movies = await fetcher.fetch_all()

    With caching (resumes from previous run):
        cache = FetchCache.from_uri("mongodb://localhost:27017/shelf")
        async with WikidataFetcher(cache=cache) as fetcher:
            movies = await fetcher.fetch_all()
    """

    def __init__(
        self,
        config: FetchConfig | None = None,
        client_config: ClientConfig | None = None,
        cache: FetchCache | None = None,
    ) -> None:
        self.config = config or FetchConfig()
        self.client = WikidataClient(client_config)
        self.cache = cache
        self._candidates: dict[str, RawMovie] = {}
        self._start_time: float = 0

    async def __aenter__(self) -> "WikidataFetcher":
        self._start_time = time.time()
        return self

    async def __aexit__(self, *args) -> None:
        pass

    def _elapsed(self) -> str:
        """Return elapsed time as string."""
        elapsed = time.time() - self._start_time
        mins, secs = divmod(int(elapsed), 60)
        return f"{mins}m {secs}s"

    def _passes_notability(self, movie: RawMovie) -> bool:
        """Check if movie passes notability floor."""
        has_external_id = (
            movie.external_ids.imdb is not None or movie.external_ids.tmdb is not None
        )
        has_enough_sitelinks = movie.sitelinks >= MIN_SITELINKS_WITHOUT_EXTERNAL_ID
        return has_external_id or has_enough_sitelinks

    def _parse_candidate(self, row: dict) -> RawMovie | None:
        """Parse a SPARQL result row into a RawMovie."""
        id_ = row.get("id", {}).get("value")
        name = row.get("filmLabel", {}).get("value")
        year_str = row.get("year", {}).get("value")
        sitelinks_str = row.get("sitelinks", {}).get("value")

        if not id_ or not name or not year_str:
            return None

        try:
            year = int(year_str)
        except ValueError:
            return None

        # Skip entries where label is just the Q-ID (no label found)
        if name.startswith("Q") and name[1:].isdigit():
            return None

        sitelinks = int(sitelinks_str) if sitelinks_str else 0

        imdb = row.get("imdb", {}).get("value")
        tmdb_str = row.get("tmdb", {}).get("value")
        tmdb = int(tmdb_str) if tmdb_str else None

        return RawMovie(
            id=id_,
            name=name,
            year=year,
            sitelinks=sitelinks,
            external_ids=ExternalIds(imdb=imdb, tmdb=tmdb),
        )

    def _merge_candidate(self, movie: RawMovie) -> None:
        """Merge a candidate into the map, handling duplicates."""
        existing = self._candidates.get(movie.id)

        if existing is None:
            self._candidates[movie.id] = movie
            return

        # Keep longer name
        if len(movie.name) > len(existing.name):
            existing.name = movie.name

        # Keep smallest year
        if movie.year < existing.year:
            existing.year = movie.year

        # Keep maximum sitelinks
        if movie.sitelinks > existing.sitelinks:
            existing.sitelinks = movie.sitelinks

        # Merge external IDs
        if movie.external_ids.imdb and not existing.external_ids.imdb:
            existing.external_ids.imdb = movie.external_ids.imdb
        if movie.external_ids.tmdb and not existing.external_ids.tmdb:
            existing.external_ids.tmdb = movie.external_ids.tmdb

    async def _fetch_tier_a(self) -> int:
        """Tier A: Global popularity backbone, fetched in chunks."""
        chunk_size = 500
        total_limit = self.config.tier_a_limit
        num_chunks = (total_limit + chunk_size - 1) // chunk_size

        console.print(Panel(
            f"[bold]Tier A: Global Popularity[/bold]\n"
            f"Fetching top {total_limit:,} films in {num_chunks} chunks of {chunk_size}",
            style="blue"
        ))

        total_count = 0
        skipped_count = 0
        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            console=console,
        ) as progress:
            self.client.set_console(progress.console)
            task = progress.add_task("Tier A", total=num_chunks)

            for chunk_idx in range(num_chunks):
                query_key = f"tier_a_chunk_{chunk_idx}"

                # Check cache
                if self.cache and self.cache.is_query_done(query_key):
                    skipped_count += 1
                    progress.update(task, advance=1, description=f"Tier A ({len(self._candidates):,} unique, {skipped_count} cached)")
                    continue

                offset = chunk_idx * chunk_size
                limit = min(chunk_size, total_limit - offset)

                query = build_candidate_query(
                    year_filter="",
                    limit=limit,
                    language=self.config.language,
                    offset=offset,
                )
                results = await self.client.query(query, f"Global #{chunk_idx + 1}")

                count = 0
                batch_movies: list[RawMovie] = []
                for row in results:
                    movie = self._parse_candidate(row)
                    if movie and self._passes_notability(movie):
                        self._merge_candidate(movie)
                        batch_movies.append(movie)
                        count += 1
                total_count += count

                # Store in cache
                if self.cache:
                    self.cache.store_candidates(batch_movies)
                    self.cache.mark_query_done(query_key, [m.id for m in batch_movies])

                progress.update(task, advance=1, description=f"Tier A ({len(self._candidates):,} unique)")

        console.print(f"  [dim]Tier A complete: {total_count:,} films added, {skipped_count} cached, {len(self._candidates):,} unique total[/dim]\n")
        return total_count

    async def _fetch_tier_b(self) -> int:
        """Tier B: Country coverage."""
        total_countries = len(self.config.country_strata)

        console.print(Panel(
            f"[bold]Tier B: Country Coverage[/bold]\n"
            f"Fetching from {total_countries} countries",
            style="green"
        ))

        total_count = 0
        skipped_count = 0
        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            console=console,
        ) as progress:
            self.client.set_console(progress.console)
            task = progress.add_task("Tier B", total=total_countries)

            for i, stratum in enumerate(self.config.country_strata, 1):
                query_key = f"tier_b_country_{stratum.wd_id}"

                # Check cache
                if self.cache and self.cache.is_query_done(query_key):
                    skipped_count += 1
                    progress.update(task, advance=1, description=f"Tier B ({len(self._candidates):,} unique, {skipped_count} cached)")
                    continue

                query = build_candidate_query(
                    year_filter="",
                    limit=stratum.limit,
                    country_filter=stratum.wd_id,
                    language=self.config.language,
                )
                results = await self.client.query(query, f"{stratum.country}")

                count = 0
                batch_movies: list[RawMovie] = []
                for row in results:
                    movie = self._parse_candidate(row)
                    if movie and self._passes_notability(movie):
                        self._merge_candidate(movie)
                        batch_movies.append(movie)
                        count += 1
                total_count += count

                # Store in cache
                if self.cache:
                    self.cache.store_candidates(batch_movies)
                    self.cache.mark_query_done(query_key, [m.id for m in batch_movies])

                progress.update(task, advance=1, description=f"Tier B ({len(self._candidates):,} unique)")

        console.print(f"  [dim]Tier B complete: {total_count:,} films added, {skipped_count} cached, {len(self._candidates):,} unique total[/dim]\n")
        return total_count

    async def _fetch_tier_c(self) -> int:
        """Tier C: Genre/format coverage."""
        total_genres = len(self.config.genre_strata)

        console.print(Panel(
            f"[bold]Tier C: Genre Coverage[/bold]\n"
            f"Fetching from {total_genres} genres",
            style="yellow"
        ))

        total_count = 0
        skipped_count = 0
        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            console=console,
        ) as progress:
            self.client.set_console(progress.console)
            task = progress.add_task("Tier C", total=total_genres)

            for i, stratum in enumerate(self.config.genre_strata, 1):
                query_key = f"tier_c_genre_{stratum.wd_id}"

                # Check cache
                if self.cache and self.cache.is_query_done(query_key):
                    skipped_count += 1
                    progress.update(task, advance=1, description=f"Tier C ({len(self._candidates):,} unique, {skipped_count} cached)")
                    continue

                query = build_genre_query(
                    genre_id=stratum.wd_id,
                    limit=stratum.limit,
                    exclude_countries=stratum.exclude_countries,
                    language=self.config.language,
                )
                results = await self.client.query(query, f"{stratum.genre}")

                count = 0
                batch_movies: list[RawMovie] = []
                for row in results:
                    movie = self._parse_candidate(row)
                    if movie and self._passes_notability(movie):
                        self._merge_candidate(movie)
                        batch_movies.append(movie)
                        count += 1
                total_count += count

                # Store in cache
                if self.cache:
                    self.cache.store_candidates(batch_movies)
                    self.cache.mark_query_done(query_key, [m.id for m in batch_movies])

                progress.update(task, advance=1, description=f"Tier C ({len(self._candidates):,} unique)")

        console.print(f"  [dim]Tier C complete: {total_count:,} films added, {skipped_count} cached, {len(self._candidates):,} unique total[/dim]\n")
        return total_count

    async def _fetch_tier_d(self) -> int:
        """Tier D: Recency buffer for recent films."""
        import datetime

        current_year = datetime.datetime.now().year
        min_year = current_year - self.config.tier_d_recent_years
        query_key = f"tier_d_recent_{min_year}"

        console.print(Panel(
            f"[bold]Tier D: Recency Buffer[/bold]\n"
            f"Fetching recent films ({min_year}+)",
            style="magenta"
        ))

        # Check cache
        if self.cache and self.cache.is_query_done(query_key):
            console.print(f"  [dim]Tier D: using cached results[/dim]\n")
            return 0

        query = build_candidate_query(
            year_filter=f"FILTER(YEAR(?date) >= {min_year})",
            limit=self.config.tier_d_limit,
            language=self.config.language,
        )
        results = await self.client.query(query, f"Recent ({min_year}+)")

        count = 0
        batch_movies: list[RawMovie] = []
        for row in results:
            movie = self._parse_candidate(row)
            # Tier D requires external ID (more lenient on sitelinks)
            if movie and (movie.external_ids.imdb or movie.external_ids.tmdb):
                self._merge_candidate(movie)
                batch_movies.append(movie)
                count += 1

        # Store in cache
        if self.cache:
            self.cache.store_candidates(batch_movies)
            self.cache.mark_query_done(query_key, [m.id for m in batch_movies])

        console.print(f"  [dim]Tier D complete: {count:,} films added, {len(self._candidates):,} unique total[/dim]\n")
        return count

    async def fetch_candidates(self) -> list[RawMovie]:
        """
        Fetch all candidate movies from Wikidata using tiered approach.

        Returns deduplicated list of RawMovie objects.
        """
        self._candidates.clear()

        # Load cached candidates first
        cached_count = 0
        if self.cache:
            cached_count = self.cache.get_candidate_count()
            if cached_count > 0:
                console.print(f"[dim]Loading {cached_count:,} cached candidates...[/dim]")
                for movie in self.cache.get_all_candidates():
                    self._merge_candidate(movie)

        console.print(Panel.fit(
            "[bold cyan]Wikidata Movie Catalog Fetch[/bold cyan]\n"
            f"Fetching ~100k films with tiered strata"
            + (f"\n[dim]{cached_count:,} already cached[/dim]" if cached_count else ""),
            style="cyan"
        ))
        console.print()

        await self._fetch_tier_a()
        await self._fetch_tier_b()
        await self._fetch_tier_c()
        await self._fetch_tier_d()

        stats = self.client.get_stats()
        console.print(Panel(
            f"[bold]Candidate Fetch Complete[/bold]\n"
            f"Unique films: [cyan]{len(self._candidates):,}[/cyan]\n"
            f"Requests: {stats['requests']:,} ({stats['retries']} retries)\n"
            f"Elapsed: {self._elapsed()}",
            style="green"
        ))

        return list(self._candidates.values())

    async def _enrich_batch(
        self, film_ids: list[str], batch_idx: int, total_batches: int
    ) -> dict[str, tuple[list[str], list[str], list[str]]]:
        """Enrich a batch of films with genres, countries, and aliases."""
        query = build_enrichment_query(film_ids, self.config.language)
        results = await self.client.query(
            query, f"Enrich #{batch_idx + 1}"
        )

        enrichment: dict[str, tuple[list[str], list[str], list[str]]] = {}

        for row in results:
            id_ = row.get("id", {}).get("value")
            if not id_:
                continue

            genres_raw = row.get("genres", {}).get("value", "")
            countries_raw = row.get("countries", {}).get("value", "")
            aliases_raw = row.get("aliases", {}).get("value", "")

            # Parse and normalize genres
            genres = sorted(set(
                normalize_genre(g.strip())
                for g in genres_raw.split("|")
                if g.strip() and normalize_genre(g.strip())
            ))

            # Parse and normalize countries
            countries = sorted(set(
                normalize_country(c.strip())
                for c in countries_raw.split("|")
                if c.strip()
            ))

            # Parse aliases (limit to 10, dedupe, exclude empty)
            aliases = [
                a.strip()
                for a in aliases_raw.split("|")
                if a.strip()
            ]
            # Dedupe while preserving order
            seen = set()
            unique_aliases = []
            for alias in aliases:
                if alias not in seen:
                    seen.add(alias)
                    unique_aliases.append(alias)
            aliases = unique_aliases[:10]

            enrichment[id_] = (genres, countries, aliases)

        return enrichment

    async def enrich_candidates(
        self, candidates: list[RawMovie]
    ) -> AsyncIterator[EnrichedMovie]:
        """
        Enrich candidates with genres, countries, and aliases.

        Yields EnrichedMovie objects as batches complete.
        """
        batch_size = self.config.batch_size

        # Build lookup by ID
        candidates_by_id = {c.id: c for c in candidates}

        # Compute popularity scores
        sitelinks = [c.sitelinks for c in candidates]
        log_scores = [math.log1p(s) for s in sitelinks]
        min_score = min(log_scores)
        max_score = max(log_scores)
        score_range = max_score - min_score if max_score > min_score else 1

        popularity_by_id = {
            candidates[i].id: round((log_scores[i] - min_score) / score_range, 3)
            for i in range(len(candidates))
        }

        # Determine which candidates need enrichment
        all_ids = [c.id for c in candidates]
        if self.cache:
            ids_to_enrich = self.cache.get_unenriched_ids(all_ids)
            cached_enrichments = self.cache.get_enrichments_bulk(
                [id_ for id_ in all_ids if id_ not in ids_to_enrich]
            )
        else:
            ids_to_enrich = all_ids
            cached_enrichments = {}

        cached_count = len(all_ids) - len(ids_to_enrich)
        total_batches = math.ceil(len(ids_to_enrich) / batch_size) if ids_to_enrich else 0

        console.print(Panel(
            f"[bold]Enrichment Phase[/bold]\n"
            f"Processing {len(candidates):,} films"
            + (f" ({cached_count:,} cached, {len(ids_to_enrich):,} to fetch)" if cached_count else f" in {total_batches} batches"),
            style="cyan"
        ))

        # Yield cached enrichments first
        for id_ in all_ids:
            if id_ in cached_enrichments:
                candidate = candidates_by_id[id_]
                genres, countries, aliases = cached_enrichments[id_]
                yield EnrichedMovie(
                    id=candidate.id,
                    name=candidate.name,
                    year=candidate.year,
                    genres=genres,
                    countries=countries,
                    decade=get_decade(candidate.year),
                    popularity=popularity_by_id[candidate.id],
                    external_ids=candidate.external_ids,
                    aliases=aliases,
                )

        # Fetch and yield remaining enrichments
        if not ids_to_enrich:
            return

        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            console=console,
        ) as progress:
            self.client.set_console(progress.console)
            task = progress.add_task("Enriching", total=total_batches)

            for batch_idx in range(total_batches):
                start = batch_idx * batch_size
                end = min(start + batch_size, len(ids_to_enrich))
                batch_ids = ids_to_enrich[start:end]

                try:
                    enrichment = await self._enrich_batch(batch_ids, batch_idx, total_batches)
                except RuntimeError as e:
                    progress.console.print(f"  [red]Batch {batch_idx + 1} failed: {e}[/red]")
                    enrichment = {}

                # Store enrichments in cache
                if self.cache and enrichment:
                    self.cache.store_enrichments_bulk(enrichment)

                for id_ in batch_ids:
                    candidate = candidates_by_id[id_]
                    genres, countries, aliases = enrichment.get(id_, ([], [], []))

                    yield EnrichedMovie(
                        id=candidate.id,
                        name=candidate.name,
                        year=candidate.year,
                        genres=genres,
                        countries=countries,
                        decade=get_decade(candidate.year),
                        popularity=popularity_by_id[candidate.id],
                        external_ids=candidate.external_ids,
                        aliases=aliases,
                    )

                progress.update(task, advance=1, description=f"Enriching ({end:,}/{len(ids_to_enrich):,})")

    async def fetch_all(self) -> list[EnrichedMovie]:
        """
        Fetch and enrich all movies.

        This is the main entry point for fetching the full catalog.
        """
        candidates = await self.fetch_candidates()

        movies = []
        async for movie in self.enrich_candidates(candidates):
            movies.append(movie)

        stats = self.client.get_stats()
        console.print(Panel(
            f"[bold green]Fetch Complete![/bold green]\n"
            f"Total films: [cyan]{len(movies):,}[/cyan]\n"
            f"Total requests: {stats['requests']:,} ({stats['retries']} retries)\n"
            f"Total time: {self._elapsed()}",
            style="green"
        ))

        return movies
