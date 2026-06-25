#!/usr/bin/env python3
"""
Seed MongoDB with movie data from Wikidata.

Usage:
    uv run scripts/seed_db.py [OPTIONS]

Options:
    --mongo-uri URI     MongoDB connection string (default: from MONGO_URI env var)
    --drop              Drop existing movies collection before seeding
    --drop-cache        Drop cached fetch data (forces re-fetch from Wikidata)
    --limit N           Limit number of movies (for testing)
"""

import argparse
import asyncio
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from pymongo import MongoClient
from rich.console import Console
from rich.panel import Panel

load_dotenv()

# Add parent to path for imports
sys.path.insert(0, str(Path(__file__).parent.parent))

from app.wikidata import FetchCache, FetchConfig, WikidataFetcher
from app.wikidata.fetcher import CountryStratum, GenreStratum

console = Console()


async def fetch_from_wikidata(
    cache: FetchCache | None, limit: int | None = None
) -> list[dict]:
    """Fetch movies from Wikidata."""
    config = FetchConfig()

    if limit:
        # Scale down all limits proportionally for testing
        scale = limit / 100000  # Default is ~100k
        config.tier_a_limit = max(100, int(config.tier_a_limit * scale))
        config.tier_d_limit = max(50, int(config.tier_d_limit * scale))
        # Scale country and genre strata
        config.country_strata = [
            CountryStratum(s.country, s.wd_id, max(10, int(s.limit * scale)))
            for s in config.country_strata[:10]  # Use fewer countries for small tests
        ] if scale < 0.1 else config.country_strata
        config.genre_strata = [
            GenreStratum(s.genre, s.wd_id, max(10, int(s.limit * scale)))
            for s in config.genre_strata[:3]  # Use fewer genres for small tests
        ] if scale < 0.1 else config.genre_strata
        console.print(f"[dim]Limited fetch: targeting ~{limit} movies[/dim]\n")

    async with WikidataFetcher(config, cache=cache) as fetcher:
        movies = await fetcher.fetch_all()

    docs = []
    for m in movies:
        doc = {
            "_id": m.id,
            "name": m.name,
            "year": m.year,
            "genres": m.genres,
            "countries": m.countries,
            "decade": m.decade,
            "popularity": m.popularity,
        }
        if m.aliases:
            doc["aliases"] = m.aliases
        if m.external_ids.imdb or m.external_ids.tmdb:
            doc["externalIds"] = {}
            if m.external_ids.imdb:
                doc["externalIds"]["imdb"] = m.external_ids.imdb
            if m.external_ids.tmdb:
                doc["externalIds"]["tmdb"] = m.external_ids.tmdb
        docs.append(doc)

    return docs


def seed_database(mongo_uri: str, docs: list[dict], drop: bool) -> None:
    """Insert documents into MongoDB."""
    console.print(Panel(
        f"[bold]MongoDB Seeding[/bold]\n"
        f"URI: {mongo_uri.split('@')[-1] if '@' in mongo_uri else mongo_uri}\n"
        f"Documents: {len(docs):,}",
        style="blue"
    ))

    client = MongoClient(mongo_uri)
    db_name = mongo_uri.rsplit("/", 1)[-1].split("?")[0] or "shelf"
    db = client[db_name]
    collection = db["movies"]

    if drop:
        console.print("  [yellow]Dropping existing movies collection...[/yellow]")
        collection.drop()

    console.print("  Creating text index on name and aliases fields...")
    collection.create_index(
        [("name", "text"), ("aliases", "text")],
        weights={"name": 10, "aliases": 1},
    )

    console.print(f"  Inserting {len(docs):,} documents...")
    try:
        result = collection.insert_many(docs, ordered=False)
        console.print(f"  [green]✓[/green] Inserted {len(result.inserted_ids):,} documents")
    except Exception as e:
        if hasattr(e, "details"):
            inserted = e.details.get("nInserted", 0)
            console.print(f"  [green]✓[/green] Inserted {inserted:,} documents (some duplicates skipped)")
        else:
            raise

    client.close()
    console.print(Panel("[bold green]Seeding Complete![/bold green]", style="green"))


def main() -> None:
    default_uri = os.getenv("MONGO_URI", "mongodb://localhost:27017/shelf")

    parser = argparse.ArgumentParser(description="Seed MongoDB with movie catalog from Wikidata")
    parser.add_argument(
        "--mongo-uri",
        default=default_uri,
        help="MongoDB connection string (default: MONGO_URI env var)",
    )
    parser.add_argument(
        "--drop",
        action="store_true",
        help="Drop existing movies collection before seeding",
    )
    parser.add_argument(
        "--drop-cache",
        action="store_true",
        help="Drop cached fetch data (forces re-fetch from Wikidata)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        help="Limit number of movies (useful for testing)",
    )
    args = parser.parse_args()

    try:
        cache = FetchCache.from_uri(args.mongo_uri)

        if args.drop_cache:
            console.print("[yellow]Dropping cached fetch data...[/yellow]")
            cache.clear()

        docs = asyncio.run(fetch_from_wikidata(cache, args.limit))
        seed_database(args.mongo_uri, docs, args.drop)
    except KeyboardInterrupt:
        console.print("\n[yellow]Interrupted by user[/yellow]")
        sys.exit(1)
    except Exception as e:
        console.print(f"\n[red]Error: {e}[/red]")
        sys.exit(1)


if __name__ == "__main__":
    main()
