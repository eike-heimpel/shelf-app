"""
MongoDB-backed cache for Wikidata fetch operations.

Stores completed queries and their results to enable resumable fetches.
"""

from dataclasses import asdict
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from pymongo import MongoClient, UpdateOne
from pymongo.database import Database

if TYPE_CHECKING:
    from .types import RawMovie


class FetchCache:
    """
    Caches Wikidata fetch results in MongoDB.

    Collections:
    - fetch_queries: Tracks which queries have been executed
    - fetch_candidates: Stores raw movie data from candidate fetches
    - fetch_enriched: Stores enriched movie data
    """

    def __init__(self, db: Database) -> None:
        self.db = db
        self._queries = db["fetch_queries"]
        self._candidates = db["fetch_candidates"]
        self._enriched = db["fetch_enriched"]

    @classmethod
    def from_uri(cls, mongo_uri: str) -> "FetchCache":
        """Create cache from MongoDB URI."""
        client: MongoClient = MongoClient(mongo_uri)
        db_name = mongo_uri.rsplit("/", 1)[-1].split("?")[0] or "shelf"
        return cls(client[db_name])

    def clear(self) -> None:
        """Clear all cached data."""
        self._queries.drop()
        self._candidates.drop()
        self._enriched.drop()

    # --- Query tracking ---

    def is_query_done(self, query_key: str) -> bool:
        """Check if a query has already been executed."""
        return self._queries.find_one({"_id": query_key}) is not None

    def mark_query_done(self, query_key: str, movie_ids: list[str]) -> None:
        """Mark a query as completed with its result IDs."""
        self._queries.update_one(
            {"_id": query_key},
            {
                "$set": {
                    "movie_ids": movie_ids,
                    "count": len(movie_ids),
                    "fetched_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )

    def get_completed_query_keys(self, prefix: str = "") -> set[str]:
        """Get all completed query keys, optionally filtered by prefix."""
        query = {"_id": {"$regex": f"^{prefix}"}} if prefix else {}
        return {doc["_id"] for doc in self._queries.find(query, {"_id": 1})}

    # --- Candidate storage ---

    def store_candidates(self, movies: list["RawMovie"]) -> None:
        """Store raw movie candidates (upsert to handle duplicates)."""
        if not movies:
            return

        ops = []
        for movie in movies:
            doc = {
                "name": movie.name,
                "year": movie.year,
                "sitelinks": movie.sitelinks,
                "external_ids": {
                    "imdb": movie.external_ids.imdb,
                    "tmdb": movie.external_ids.tmdb,
                },
            }
            ops.append(UpdateOne({"_id": movie.id}, {"$set": doc}, upsert=True))

        self._candidates.bulk_write(ops, ordered=False)

    def get_all_candidates(self) -> list["RawMovie"]:
        """Load all cached candidates."""
        from .types import ExternalIds, RawMovie

        results = []
        for doc in self._candidates.find():
            ext = doc.get("external_ids", {})
            results.append(
                RawMovie(
                    id=doc["_id"],
                    name=doc["name"],
                    year=doc["year"],
                    sitelinks=doc.get("sitelinks", 0),
                    external_ids=ExternalIds(
                        imdb=ext.get("imdb"),
                        tmdb=ext.get("tmdb"),
                    ),
                )
            )
        return results

    def get_candidate_count(self) -> int:
        """Get count of cached candidates."""
        return self._candidates.count_documents({})

    # --- Enrichment storage ---

    def is_enriched(self, movie_id: str) -> bool:
        """Check if a movie has been enriched."""
        return self._enriched.find_one({"_id": movie_id}) is not None

    def get_unenriched_ids(self, movie_ids: list[str]) -> list[str]:
        """Filter to only IDs that haven't been enriched yet."""
        enriched = {
            doc["_id"]
            for doc in self._enriched.find({"_id": {"$in": movie_ids}}, {"_id": 1})
        }
        return [id_ for id_ in movie_ids if id_ not in enriched]

    def store_enrichment(
        self,
        movie_id: str,
        genres: list[str],
        countries: list[str],
        aliases: list[str],
    ) -> None:
        """Store enrichment data for a movie."""
        self._enriched.update_one(
            {"_id": movie_id},
            {
                "$set": {
                    "genres": genres,
                    "countries": countries,
                    "aliases": aliases,
                    "enriched_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )

    def store_enrichments_bulk(
        self,
        enrichments: dict[str, tuple[list[str], list[str], list[str]]],
    ) -> None:
        """Store multiple enrichments at once."""
        if not enrichments:
            return

        ops = []
        now = datetime.now(timezone.utc)
        for movie_id, (genres, countries, aliases) in enrichments.items():
            ops.append(
                UpdateOne(
                    {"_id": movie_id},
                    {
                        "$set": {
                            "genres": genres,
                            "countries": countries,
                            "aliases": aliases,
                            "enriched_at": now,
                        }
                    },
                    upsert=True,
                )
            )

        self._enriched.bulk_write(ops, ordered=False)

    def get_enrichment(
        self, movie_id: str
    ) -> tuple[list[str], list[str], list[str]] | None:
        """Get cached enrichment for a movie."""
        doc = self._enriched.find_one({"_id": movie_id})
        if doc:
            return (
                doc.get("genres", []),
                doc.get("countries", []),
                doc.get("aliases", []),
            )
        return None

    def get_enrichments_bulk(
        self, movie_ids: list[str]
    ) -> dict[str, tuple[list[str], list[str], list[str]]]:
        """Get cached enrichments for multiple movies."""
        result = {}
        for doc in self._enriched.find({"_id": {"$in": movie_ids}}):
            result[doc["_id"]] = (
                doc.get("genres", []),
                doc.get("countries", []),
                doc.get("aliases", []),
            )
        return result

    def get_enriched_count(self) -> int:
        """Get count of enriched movies."""
        return self._enriched.count_documents({})
