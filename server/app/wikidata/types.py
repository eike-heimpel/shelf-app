"""Type definitions for Wikidata movie data."""

from dataclasses import dataclass, field


@dataclass
class ExternalIds:
    imdb: str | None = None
    tmdb: int | None = None


@dataclass
class RawMovie:
    """Movie data from candidate fetch (before enrichment)."""

    id: str  # Wikidata Q-ID
    name: str
    year: int
    sitelinks: int = 0
    external_ids: ExternalIds = field(default_factory=ExternalIds)


@dataclass
class EnrichedMovie:
    """Fully enriched movie ready for database insertion."""

    id: str
    name: str
    year: int
    genres: list[str]
    countries: list[str]
    decade: str
    popularity: float
    external_ids: ExternalIds
    aliases: list[str] = field(default_factory=list)
