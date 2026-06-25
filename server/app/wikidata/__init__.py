"""
Wikidata movie catalog fetcher.

Fetches movie data from Wikidata SPARQL endpoint with rate limiting,
retry logic, and batch processing for scale (100k+ movies).
"""

from .cache import FetchCache
from .fetcher import WikidataFetcher, FetchConfig
from .types import RawMovie, EnrichedMovie

__all__ = ["WikidataFetcher", "FetchConfig", "FetchCache", "RawMovie", "EnrichedMovie"]
