"""SPARQL query builders for Wikidata movie fetching."""


def build_candidate_query(
    year_filter: str,
    limit: int,
    country_filter: str | None = None,
    language: str = "en",
    offset: int = 0,
) -> str:
    """
    Build SPARQL query for fetching candidate films.

    Args:
        year_filter: SPARQL FILTER clause for year (e.g., "FILTER(YEAR(?date) >= 2015)")
        limit: Maximum number of results
        country_filter: Optional Wikidata Q-ID for country filtering (e.g., "Q17" for Japan)
        language: Language code for labels
        offset: Number of results to skip (for pagination)
    """
    country_clause = f"?film wdt:P495 wd:{country_filter} ." if country_filter else ""
    offset_clause = f"OFFSET {offset}" if offset > 0 else ""

    return f"""
SELECT
  (STRAFTER(STR(?film), "entity/") AS ?id)
  ?filmLabel
  (MIN(YEAR(?date)) AS ?year)
  ?sitelinks
  (SAMPLE(?imdb) AS ?imdb)
  (SAMPLE(?tmdb) AS ?tmdb)
WHERE {{
  ?film wdt:P31 wd:Q11424;        # instance of film
        wdt:P577 ?date.           # publication date

  {year_filter}
  {country_clause}

  ?film wikibase:sitelinks ?sitelinks.

  OPTIONAL {{ ?film wdt:P345 ?imdb. }}  # IMDb ID
  OPTIONAL {{ ?film wdt:P4947 ?tmdb. }} # TMDB ID

  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "{language}". }}
}}
GROUP BY ?film ?filmLabel ?sitelinks
ORDER BY DESC(?sitelinks)
LIMIT {limit}
{offset_clause}
"""


def build_genre_query(
    genre_id: str,
    limit: int,
    exclude_countries: list[str] | None = None,
    language: str = "en",
) -> str:
    """
    Build SPARQL query for fetching films by genre.

    Args:
        genre_id: Wikidata Q-ID for genre (e.g., "Q93204" for documentary)
        limit: Maximum number of results
        exclude_countries: List of Wikidata Q-IDs to exclude
        language: Language code for labels
    """
    exclude_clause = ""
    if exclude_countries:
        exclude_clause = "\n  ".join(
            f"FILTER NOT EXISTS {{ ?film wdt:P495 wd:{c} . }}"
            for c in exclude_countries
        )

    return f"""
SELECT
  (STRAFTER(STR(?film), "entity/") AS ?id)
  ?filmLabel
  (MIN(YEAR(?date)) AS ?year)
  ?sitelinks
  (SAMPLE(?imdb) AS ?imdb)
  (SAMPLE(?tmdb) AS ?tmdb)
WHERE {{
  ?film wdt:P31 wd:Q11424;        # instance of film
        wdt:P577 ?date;           # publication date
        wdt:P136 wd:{genre_id}.   # genre

  {exclude_clause}

  ?film wikibase:sitelinks ?sitelinks.

  OPTIONAL {{ ?film wdt:P345 ?imdb. }}  # IMDb ID
  OPTIONAL {{ ?film wdt:P4947 ?tmdb. }} # TMDB ID

  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "{language}". }}
}}
GROUP BY ?film ?filmLabel ?sitelinks
ORDER BY DESC(?sitelinks)
LIMIT {limit}
"""


def build_enrichment_query(film_ids: list[str], language: str = "en") -> str:
    """
    Build SPARQL query for enriching films with genres, countries, and aliases.

    Args:
        film_ids: List of Wikidata Q-IDs to enrich
        language: Language code for labels
    """
    values_clause = " ".join(f"wd:{id}" for id in film_ids)

    return f"""
SELECT ?id (GROUP_CONCAT(DISTINCT ?genreLabel; separator="|") AS ?genres)
          (GROUP_CONCAT(DISTINCT ?countryLabel; separator="|") AS ?countries)
          (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases)
WHERE {{
  VALUES ?film {{ {values_clause} }}
  BIND(STRAFTER(STR(?film), "entity/") AS ?id)

  OPTIONAL {{
    ?film wdt:P136 ?genre.
    ?genre rdfs:label ?genreLabel.
    FILTER(LANG(?genreLabel) = "{language}")
  }}

  OPTIONAL {{
    ?film wdt:P495 ?country.
    ?country rdfs:label ?countryLabel.
    FILTER(LANG(?countryLabel) = "{language}")
  }}

  OPTIONAL {{
    ?film skos:altLabel ?alias.
    FILTER(LANG(?alias) = "{language}")
  }}
}}
GROUP BY ?id
"""
