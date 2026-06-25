/**
 * Shelf – Movie Catalog Fetch Script
 *
 * Fetches ~1000 popular movies from Wikidata (CC0 public domain).
 * Two-step pipeline: (A) fetch candidates + core fields, (B) enrich genres/countries in batches.
 *
 * Usage: node scripts/fetch-movies.js [--total=1000] [--recent-year=2015] [--batch-size=200]
 *
 * No API key needed - Wikidata is fully open.
 */

import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================================
// Configuration
// ============================================================================

const CONFIG = {
	N_TOTAL: 10000,
	RECENT_YEAR_MIN: 2015,
	CLASSIC_YEAR_MAX: 2000,

	// Base popularity queries (any country, sorted by sitelinks)
	N_RECENT: 1450,
	N_OLDER: 1450,
	N_CLASSIC: 1600,
	// = ~4,500 base popular films

	// Diversity strata (country-specific queries)
	// Fetches top films from non-English cinema traditions
	DIVERSITY_STRATA: [
		// Existing (scaled 1.8x)
		{ country: 'Japan', wdId: 'Q17', limit: 720 },
		{ country: 'France', wdId: 'Q142', limit: 720 },
		{ country: 'South Korea', wdId: 'Q884', limit: 720 },
		{ country: 'India', wdId: 'Q668', limit: 720 },
		{ country: 'Germany', wdId: 'Q183', limit: 360 },
		{ country: 'Italy', wdId: 'Q38', limit: 360 },
		{ country: 'Hong Kong', wdId: 'Q8646', limit: 270 },
		{ country: 'Spain', wdId: 'Q29', limit: 270 },
		{ country: 'Russia', wdId: 'Q159', limit: 180 },
		{ country: 'China', wdId: 'Q148', limit: 180 },
		// New countries
		{ country: 'United Kingdom', wdId: 'Q145', limit: 360 },
		{ country: 'Brazil', wdId: 'Q155', limit: 270 },
		{ country: 'Mexico', wdId: 'Q96', limit: 270 },
		{ country: 'Argentina', wdId: 'Q414', limit: 180 },
		{ country: 'Sweden', wdId: 'Q34', limit: 135 },
		{ country: 'Denmark', wdId: 'Q35', limit: 135 },
		{ country: 'Australia', wdId: 'Q408', limit: 180 },
		{ country: 'Poland', wdId: 'Q36', limit: 180 },
		{ country: 'Iran', wdId: 'Q794', limit: 180 },
		{ country: 'Turkey', wdId: 'Q43', limit: 180 }
	],
	// = ~6,570 diversity films

	// Genre strata (for underrepresented genres)
	GENRE_STRATA: [
		{ genre: 'Documentary', wdId: 'Q93204', limit: 360 },
		{ genre: 'Animation', wdId: 'Q202866', limit: 270, excludeCountries: ['Q30', 'Q17'] }, // exclude US, Japan (already well covered)
		{ genre: 'Horror', wdId: 'Q200092', limit: 270 },
		{ genre: 'Silent film', wdId: 'Q226730', limit: 180 }
	],
	// = ~1,080 genre films
	// Total raw: ~12,150 → ~10,000 after deduplication

	LANGUAGE: 'en',
	REQUIRE_ENWIKI: false, // Allow non-English Wikipedia articles for diversity
	REQUIRE_IMDB_ID: false,
	BATCH_SIZE: 200,
	RATE_LIMIT_MS: 1000,
	MAX_RETRIES: 3,
	RETRY_BACKOFF_BASE_MS: 1000,
	WIKIDATA_ENDPOINT: 'https://query.wikidata.org/sparql'
};

// Parse CLI args
const args = process.argv.slice(2);
for (const arg of args) {
	const [key, value] = arg.split('=');
	if (key === '--total') CONFIG.N_TOTAL = parseInt(value, 10);
	if (key === '--recent-year') CONFIG.RECENT_YEAR_MIN = parseInt(value, 10);
	if (key === '--batch-size') CONFIG.BATCH_SIZE = parseInt(value, 10);
}

// ============================================================================
// Normalization Maps
// ============================================================================

const GENRE_NORMALIZE = {
	'action film': 'action',
	'adventure film': 'adventure',
	'animated film': 'animation',
	'animation': 'animation',
	'comedy film': 'comedy',
	'comedy': 'comedy',
	'crime film': 'crime',
	'crime fiction film': 'crime',
	'documentary film': 'documentary',
	'documentary': 'documentary',
	'drama film': 'drama',
	'drama': 'drama',
	'family film': 'family',
	'fantasy film': 'fantasy',
	'fantasy': 'fantasy',
	'historical film': 'history',
	'horror film': 'horror',
	'horror': 'horror',
	'musical film': 'music',
	'musical': 'music',
	'mystery film': 'mystery',
	'romance film': 'romance',
	'romantic comedy': 'romance',
	'science fiction film': 'sci-fi',
	'thriller film': 'thriller',
	'thriller': 'thriller',
	'war film': 'war',
	'western film': 'western',
	'western': 'western',
	'biographical film': 'drama',
	'noir film': 'crime',
	'film noir': 'crime',
	'slasher film': 'horror',
	'zombie film': 'horror',
	'superhero film': 'action',
	'martial arts film': 'action',
	'spy film': 'thriller',
	'psychological thriller': 'thriller',
	'romantic drama': 'romance',
	'coming-of-age film': 'drama',
	'sports film': 'drama',
	'heist film': 'crime',
	'disaster film': 'action',
	'christmas film': 'family'
};

const COUNTRY_NORMALIZE = {
	'United States of America': 'US',
	'United States': 'US',
	'United Kingdom': 'UK',
	'France': 'FR',
	'Germany': 'DE',
	'Japan': 'JP',
	'South Korea': 'KR',
	'Italy': 'IT',
	'Spain': 'ES',
	'Canada': 'CA',
	'Australia': 'AU',
	'India': 'IN',
	"People's Republic of China": 'CN',
	'China': 'CN',
	'Brazil': 'BR',
	'Mexico': 'MX',
	'New Zealand': 'NZ',
	'Sweden': 'SE',
	'Denmark': 'DK',
	'Norway': 'NO',
	'Hong Kong': 'HK',
	'Taiwan': 'TW',
	'Argentina': 'AR',
	'Ireland': 'IE',
	'Belgium': 'BE',
	'Netherlands': 'NL',
	'Poland': 'PL',
	'Russia': 'RU',
	'Soviet Union': 'RU',
	'Thailand': 'TH',
	'Switzerland': 'CH',
	'Austria': 'AT',
	'Czech Republic': 'CZ',
	'Czechoslovakia': 'CZ',
	'Hungary': 'HU',
	'Finland': 'FI',
	'Portugal': 'PT',
	'Greece': 'GR',
	'Turkey': 'TR',
	'Israel': 'IL',
	'South Africa': 'ZA',
	'Singapore': 'SG',
	'Philippines': 'PH',
	'Indonesia': 'ID',
	'Malaysia': 'MY',
	'Vietnam': 'VN',
	'West Germany': 'DE',
	'East Germany': 'DE'
};

// ============================================================================
// Utilities
// ============================================================================

function normalizeGenre(genre) {
	const lower = genre.toLowerCase();
	return GENRE_NORMALIZE[lower] || null;
}

function normalizeCountry(country) {
	return COUNTRY_NORMALIZE[country] || country.slice(0, 2).toUpperCase();
}

function getDecade(year) {
	return `${Math.floor(year / 10) * 10}s`;
}

async function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// HTTP with Retry Logic
// ============================================================================

async function fetchWithRetry(url, options = {}, retries = CONFIG.MAX_RETRIES) {
	for (let attempt = 1; attempt <= retries; attempt++) {
		try {
			const response = await fetch(url, {
				...options,
				headers: {
					Accept: 'application/sparql-results+json',
					'User-Agent': 'Shelf-CatalogBuilder/1.0',
					...options.headers
				}
			});

			if (!response.ok) {
				throw new Error(`HTTP ${response.status}: ${response.statusText}`);
			}

			return response;
		} catch (error) {
			const isLastAttempt = attempt === retries;
			if (isLastAttempt) {
				throw error;
			}

			const backoffMs = CONFIG.RETRY_BACKOFF_BASE_MS * Math.pow(3, attempt - 1);
			console.warn(
				`  ⚠️  Attempt ${attempt}/${retries} failed: ${error.message}. Retrying in ${backoffMs}ms...`
			);
			await sleep(backoffMs);
		}
	}
}

async function querySparql(query, description) {
	const url = `${CONFIG.WIKIDATA_ENDPOINT}?query=${encodeURIComponent(query)}`;
	console.log(`  Querying: ${description}...`);

	const response = await fetchWithRetry(url);
	const data = await response.json();

	console.log(`  ✓ Got ${data.results.bindings.length} results`);
	return data.results.bindings;
}

// ============================================================================
// Step A: Fetch Candidates (Recent + Older)
// ============================================================================

function buildCandidateQuery(yearFilter, limit, countryFilter = null) {
	const imdbFilter = CONFIG.REQUIRE_IMDB_ID ? 'FILTER(BOUND(?imdb))' : '';
	const wikiFilter = CONFIG.REQUIRE_ENWIKI
		? `?article schema:about ?film;
           schema:isPartOf <https://en.wikipedia.org/> .`
		: '';
	const countryClause = countryFilter ? `?film wdt:P495 wd:${countryFilter} .` : '';

	return `
SELECT
  (STRAFTER(STR(?film), "entity/") AS ?id)
  ?filmLabel
  (MIN(YEAR(?date)) AS ?year)
  ?sitelinks
  (SAMPLE(?imdb) AS ?imdb)
  (SAMPLE(?tmdb) AS ?tmdb)
WHERE {
  ?film wdt:P31 wd:Q11424;        # instance of film
        wdt:P577 ?date.           # publication date

  ${yearFilter}
  ${countryClause}

  # Notability filters
  ${wikiFilter}
  ?film wikibase:sitelinks ?sitelinks.

  # External IDs
  OPTIONAL { ?film wdt:P345 ?imdb. }  # IMDb ID
  OPTIONAL { ?film wdt:P4947 ?tmdb. } # TMDB ID

  ${imdbFilter}

  SERVICE wikibase:label { bd:serviceParam wikibase:language "${CONFIG.LANGUAGE}". }
}
GROUP BY ?film ?filmLabel ?sitelinks
ORDER BY DESC(?sitelinks)
LIMIT ${limit}
`;
}

function buildGenreQuery(genreId, limit, excludeCountries = []) {
	const imdbFilter = CONFIG.REQUIRE_IMDB_ID ? 'FILTER(BOUND(?imdb))' : '';
	const wikiFilter = CONFIG.REQUIRE_ENWIKI
		? `?article schema:about ?film;
           schema:isPartOf <https://en.wikipedia.org/> .`
		: '';
	const excludeClause = excludeCountries.length
		? excludeCountries.map((c) => `FILTER NOT EXISTS { ?film wdt:P495 wd:${c} . }`).join('\n  ')
		: '';

	return `
SELECT
  (STRAFTER(STR(?film), "entity/") AS ?id)
  ?filmLabel
  (MIN(YEAR(?date)) AS ?year)
  ?sitelinks
  (SAMPLE(?imdb) AS ?imdb)
  (SAMPLE(?tmdb) AS ?tmdb)
WHERE {
  ?film wdt:P31 wd:Q11424;        # instance of film
        wdt:P577 ?date;           # publication date
        wdt:P136 wd:${genreId}.   # genre

  ${excludeClause}

  # Notability filters
  ${wikiFilter}
  ?film wikibase:sitelinks ?sitelinks.

  # External IDs
  OPTIONAL { ?film wdt:P345 ?imdb. }  # IMDb ID
  OPTIONAL { ?film wdt:P4947 ?tmdb. } # TMDB ID

  ${imdbFilter}

  SERVICE wikibase:label { bd:serviceParam wikibase:language "${CONFIG.LANGUAGE}". }
}
GROUP BY ?film ?filmLabel ?sitelinks
ORDER BY DESC(?sitelinks)
LIMIT ${limit}
`;
}

async function fetchCandidates() {
	console.log('\n📥 Step A: Fetching candidate films...');
	console.log('  Base popular queries (any country):');

	// A1: Recent films (2015+)
	const recentQuery = buildCandidateQuery(
		`FILTER(YEAR(?date) >= ${CONFIG.RECENT_YEAR_MIN})`,
		CONFIG.N_RECENT
	);
	const recentResults = await querySparql(recentQuery, `Recent (>= ${CONFIG.RECENT_YEAR_MIN})`);
	await sleep(CONFIG.RATE_LIMIT_MS);

	// A2: Mid-era films (2000-2014)
	const midQuery = buildCandidateQuery(
		`FILTER(YEAR(?date) >= ${CONFIG.CLASSIC_YEAR_MAX} && YEAR(?date) < ${CONFIG.RECENT_YEAR_MIN})`,
		CONFIG.N_OLDER
	);
	const midResults = await querySparql(
		midQuery,
		`Mid-era (${CONFIG.CLASSIC_YEAR_MAX}-${CONFIG.RECENT_YEAR_MIN - 1})`
	);
	await sleep(CONFIG.RATE_LIMIT_MS);

	// A3: Classic films (pre-2000)
	const classicQuery = buildCandidateQuery(
		`FILTER(YEAR(?date) < ${CONFIG.CLASSIC_YEAR_MAX})`,
		CONFIG.N_CLASSIC
	);
	const classicResults = await querySparql(classicQuery, `Classic (< ${CONFIG.CLASSIC_YEAR_MAX})`);
	await sleep(CONFIG.RATE_LIMIT_MS);

	// A4: Diversity strata (country-specific queries)
	console.log('\n  Diversity strata (country-specific):');
	const diversityResults = [];

	for (const stratum of CONFIG.DIVERSITY_STRATA) {
		const query = buildCandidateQuery('', stratum.limit, stratum.wdId);
		const results = await querySparql(query, `${stratum.country} (top ${stratum.limit})`);
		diversityResults.push(...results);
		await sleep(CONFIG.RATE_LIMIT_MS);
	}

	// A5: Genre strata (underrepresented genres)
	console.log('\n  Genre strata (underrepresented genres):');
	const genreResults = [];

	for (const stratum of CONFIG.GENRE_STRATA) {
		const query = buildGenreQuery(stratum.wdId, stratum.limit, stratum.excludeCountries || []);
		const results = await querySparql(query, `${stratum.genre} (top ${stratum.limit})`);
		genreResults.push(...results);
		await sleep(CONFIG.RATE_LIMIT_MS);
	}

	// Merge and deduplicate
	const candidatesMap = new Map();
	let duplicateCount = 0;

	for (const row of [...recentResults, ...midResults, ...classicResults, ...diversityResults, ...genreResults]) {
		const id = row.id?.value;
		const name = row.filmLabel?.value;
		const year = parseInt(row.year?.value, 10);
		const sitelinks = parseInt(row.sitelinks?.value, 10);
		const imdb = row.imdb?.value;
		const tmdb = row.tmdb?.value ? parseInt(row.tmdb.value, 10) : undefined;

		// Skip invalid entries
		if (!id || !name || !year || isNaN(year) || name.startsWith('Q')) {
			continue;
		}

		// Dedupe: merge fields with precedence rules
		if (candidatesMap.has(id)) {
			duplicateCount++;
			const existing = candidatesMap.get(id);

			// Keep longer name if different
			if (name.length > existing.name.length) {
				existing.name = name;
			}

			// Keep smallest year
			if (year < existing.year) {
				existing.year = year;
			}

			// Keep maximum sitelinks
			if (sitelinks > existing.sitelinks) {
				existing.sitelinks = sitelinks;
			}

			// Merge external IDs
			if (imdb && !existing.externalIds.imdb) {
				existing.externalIds.imdb = imdb;
			}
			if (tmdb && !existing.externalIds.tmdb) {
				existing.externalIds.tmdb = tmdb;
			}
		} else {
			candidatesMap.set(id, {
				id,
				name,
				year,
				sitelinks: sitelinks || 0,
				externalIds: {
					...(imdb && { imdb }),
					...(tmdb && { tmdb })
				}
			});
		}
	}

	const baseCount = recentResults.length + midResults.length + classicResults.length;
	const diversityCount = diversityResults.length;
	const genreCount = genreResults.length;

	console.log(`\n  ✓ Fetched ${baseCount} base popular films`);
	console.log(`  ✓ Fetched ${diversityCount} diversity films`);
	console.log(`  ✓ Fetched ${genreCount} genre films`);
	console.log(`  ✓ Total rows: ${baseCount + diversityCount + genreCount}`);
	console.log(`  ✓ Deduped to ${candidatesMap.size} unique films`);
	if (duplicateCount > 0) {
		console.log(`  ℹ️  Merged ${duplicateCount} duplicates (overlap between strata)`);
	}

	return Array.from(candidatesMap.values());
}

// ============================================================================
// Step B: Enrich Genres + Countries (Batch)
// ============================================================================

function buildEnrichmentQuery(filmIds) {
	const valuesClause = filmIds.map((id) => `wd:${id}`).join(' ');

	return `
SELECT ?id (GROUP_CONCAT(DISTINCT ?genreLabel; separator="|") AS ?genres)
          (GROUP_CONCAT(DISTINCT ?countryLabel; separator="|") AS ?countries)
          (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases)
WHERE {
  VALUES ?film { ${valuesClause} }
  BIND(STRAFTER(STR(?film), "entity/") AS ?id)

  OPTIONAL {
    ?film wdt:P136 ?genre.
    ?genre rdfs:label ?genreLabel.
    FILTER(LANG(?genreLabel) = "${CONFIG.LANGUAGE}")
  }

  OPTIONAL {
    ?film wdt:P495 ?country.
    ?country rdfs:label ?countryLabel.
    FILTER(LANG(?countryLabel) = "${CONFIG.LANGUAGE}")
  }

  OPTIONAL {
    ?film skos:altLabel ?alias.
    FILTER(LANG(?alias) = "${CONFIG.LANGUAGE}")
  }
}
GROUP BY ?id
`;
}

async function enrichBatch(filmIds, batchIndex, totalBatches) {
	const query = buildEnrichmentQuery(filmIds);
	const results = await querySparql(
		query,
		`Batch ${batchIndex + 1}/${totalBatches} (${filmIds.length} films)`
	);

	const enrichmentMap = new Map();

	for (const row of results) {
		const id = row.id?.value;
		const genresRaw = row.genres?.value || '';
		const countriesRaw = row.countries?.value || '';
		const aliasesRaw = row.aliases?.value || '';

		if (!id) continue;

		// Parse and normalize genres
		const genres = genresRaw
			.split('|')
			.map((g) => g.trim())
			.filter((g) => g)
			.map(normalizeGenre)
			.filter((g) => g)
			.filter((g, i, arr) => arr.indexOf(g) === i) // dedupe
			.sort();

		// Parse and normalize countries
		const countries = countriesRaw
			.split('|')
			.map((c) => c.trim())
			.filter((c) => c)
			.map(normalizeCountry)
			.filter((c, i, arr) => arr.indexOf(c) === i) // dedupe
			.sort();

		// Parse aliases (alternate titles for search)
		const aliases = aliasesRaw
			.split('|')
			.map((a) => a.trim())
			.filter((a) => a)
			.filter((a, i, arr) => arr.indexOf(a) === i) // dedupe
			.slice(0, 10); // limit to 10 aliases per film

		enrichmentMap.set(id, { genres, countries, aliases });
	}

	return enrichmentMap;
}

async function enrichCandidates(candidates) {
	console.log('\n🎨 Step B: Enriching genres + countries...');

	const batches = [];
	for (let i = 0; i < candidates.length; i += CONFIG.BATCH_SIZE) {
		batches.push(candidates.slice(i, i + CONFIG.BATCH_SIZE));
	}

	console.log(`  ℹ️  Processing ${batches.length} batches of ~${CONFIG.BATCH_SIZE} films each`);

	const enrichmentMap = new Map();
	const failedBatches = [];

	for (let i = 0; i < batches.length; i++) {
		const batch = batches[i];
		const filmIds = batch.map((c) => c.id);

		try {
			const batchData = await enrichBatch(filmIds, i, batches.length);
			for (const [id, data] of batchData) {
				enrichmentMap.set(id, data);
			}
			await sleep(CONFIG.RATE_LIMIT_MS);
		} catch (error) {
			console.error(`  ❌ Batch ${i + 1}/${batches.length} failed: ${error.message}`);
			failedBatches.push(i);
		}
	}

	if (failedBatches.length > 0) {
		console.warn(
			`  ⚠️  ${failedBatches.length} batches failed. Films in those batches will have empty genres/countries.`
		);
	}

	console.log(`  ✓ Enriched ${enrichmentMap.size} films with metadata`);

	return enrichmentMap;
}

// ============================================================================
// Step C: Compute Popularity + Finalize
// ============================================================================

function computePopularity(candidates) {
	console.log('\n📊 Computing popularity scores...');

	// Compute log1p scores
	const scores = candidates.map((c) => Math.log1p(c.sitelinks));
	const minScore = Math.min(...scores);
	const maxScore = Math.max(...scores);

	if (maxScore === minScore) {
		console.warn(
			'  ⚠️  All films have identical sitelinks. Setting popularity = 0.5 for all.'
		);
		return candidates.map(() => 0.5);
	}

	// Normalize to [0, 1]
	const normalized = scores.map((score) => (score - minScore) / (maxScore - minScore));

	console.log(
		`  ✓ Popularity range: ${Math.min(...normalized).toFixed(3)} - ${Math.max(...normalized).toFixed(3)}`
	);
	console.log(
		`  ℹ️  Sitelinks range: ${Math.min(...candidates.map((c) => c.sitelinks))} - ${Math.max(...candidates.map((c) => c.sitelinks))}`
	);

	return normalized;
}

function buildFinalCatalog(candidates, enrichmentMap, popularityScores) {
	console.log('\n🏗️  Building final catalog...');

	return candidates.map((candidate, index) => {
		const enrichment = enrichmentMap.get(candidate.id) || { genres: [], countries: [], aliases: [] };

		const movie = {
			id: candidate.id,
			name: candidate.name,
			year: candidate.year,
			genres: enrichment.genres,
			countries: enrichment.countries,
			decade: getDecade(candidate.year),
			moods: [], // Explicitly empty per spec
			popularity: Math.round(popularityScores[index] * 1000) / 1000, // 3 decimal places
			externalIds: candidate.externalIds
		};

		// Only include aliases if non-empty
		if (enrichment.aliases && enrichment.aliases.length > 0) {
			movie.aliases = enrichment.aliases;
		}

		return movie;
	});
}

// ============================================================================
// Stats + Output
// ============================================================================

function printStats(catalog) {
	console.log('\n📈 Catalog Statistics:');
	console.log(`  Total films: ${catalog.length}`);

	// External IDs coverage
	const withImdb = catalog.filter((m) => m.externalIds.imdb).length;
	const withTmdb = catalog.filter((m) => m.externalIds.tmdb).length;
	console.log(`  With IMDb ID: ${withImdb} (${((withImdb / catalog.length) * 100).toFixed(1)}%)`);
	console.log(`  With TMDB ID: ${withTmdb} (${((withTmdb / catalog.length) * 100).toFixed(1)}%)`);

	// Metadata coverage
	const withGenres = catalog.filter((m) => m.genres.length > 0).length;
	const withCountries = catalog.filter((m) => m.countries.length > 0).length;
	const withAliases = catalog.filter((m) => m.aliases && m.aliases.length > 0).length;
	console.log(
		`  With genres: ${withGenres} (${((withGenres / catalog.length) * 100).toFixed(1)}%)`
	);
	console.log(
		`  With countries: ${withCountries} (${((withCountries / catalog.length) * 100).toFixed(1)}%)`
	);
	console.log(
		`  With aliases: ${withAliases} (${((withAliases / catalog.length) * 100).toFixed(1)}%)`
	);

	// Popularity distribution
	const popularities = catalog.map((m) => m.popularity);
	console.log(
		`  Popularity range: ${Math.min(...popularities).toFixed(3)} - ${Math.max(...popularities).toFixed(3)}`
	);

	// Decade distribution
	const decades = {};
	for (const m of catalog) {
		decades[m.decade] = (decades[m.decade] || 0) + 1;
	}
	console.log('\n  Decade distribution:');
	Object.entries(decades)
		.sort((a, b) => a[0].localeCompare(b[0]))
		.forEach(([decade, count]) => {
			console.log(`    ${decade}: ${count}`);
		});

	// Top genres
	const genreCounts = {};
	for (const m of catalog) {
		for (const g of m.genres) {
			genreCounts[g] = (genreCounts[g] || 0) + 1;
		}
	}
	console.log('\n  Top genres:');
	Object.entries(genreCounts)
		.sort((a, b) => b[1] - a[1])
		.slice(0, 10)
		.forEach(([genre, count]) => {
			console.log(`    ${genre}: ${count}`);
		});
}

async function writeCatalog(catalog) {
	const outPath = join(__dirname, '../src/lib/catalog/data/movies.json');

	fs.writeFileSync(outPath, JSON.stringify(catalog, null, '\t'));

	console.log(`\n✅ Written ${catalog.length} movies to: ${outPath}`);
}

// ============================================================================
// Main Pipeline
// ============================================================================

async function main() {
	console.log('🎬 Shelf Movie Catalog Fetch');
	console.log('================================\n');
	console.log(`Configuration:`);
	console.log(`  Target: ~${CONFIG.N_TOTAL} films`);
	console.log(
		`  Base popular: ${CONFIG.N_RECENT + CONFIG.N_OLDER + CONFIG.N_CLASSIC} (${CONFIG.N_RECENT} recent, ${CONFIG.N_OLDER} mid, ${CONFIG.N_CLASSIC} classic)`
	);
	const diversityTotal = CONFIG.DIVERSITY_STRATA.reduce((sum, s) => sum + s.limit, 0);
	console.log(`  Diversity strata: ${diversityTotal} across ${CONFIG.DIVERSITY_STRATA.length} countries`);
	const genreTotal = CONFIG.GENRE_STRATA.reduce((sum, s) => sum + s.limit, 0);
	console.log(`  Genre strata: ${genreTotal} across ${CONFIG.GENRE_STRATA.length} genres`);
	console.log(`  Require English Wikipedia: ${CONFIG.REQUIRE_ENWIKI}`);
	console.log(`  Require IMDb ID: ${CONFIG.REQUIRE_IMDB_ID}`);
	console.log(`  Batch size: ${CONFIG.BATCH_SIZE}`);
	console.log(`  Rate limit: ${CONFIG.RATE_LIMIT_MS}ms between requests\n`);

	try {
		// Step A: Fetch candidates
		const candidates = await fetchCandidates();

		if (candidates.length === 0) {
			throw new Error('No candidates fetched. Check query filters.');
		}

		// Step B: Enrich with genres/countries
		const enrichmentMap = await enrichCandidates(candidates);

		// Step C: Compute popularity
		const popularityScores = computePopularity(candidates);

		// Step D: Build final catalog
		const catalog = buildFinalCatalog(candidates, enrichmentMap, popularityScores);

		// Output
		printStats(catalog);
		await writeCatalog(catalog);

		console.log('\n✨ Done!\n');
	} catch (error) {
		console.error(`\n❌ Fatal error: ${error.message}`);
		console.error(error.stack);
		process.exit(1);
	}
}

main();
