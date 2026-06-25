/**
 * Catalog Provider Types
 *
 * Defines the interface for movie catalog data sources.
 * Implementations can be bundled JSON, remote API, or hybrid.
 */

export interface CatalogTitle {
	id: string;
	name: string;
	year: number;
	genres: string[];
	countries: string[];
	decade: string;
	moods: string[];
	popularity: number; // 0-1 normalized, higher = more widely known
	externalIds?: {
		tmdb?: number;
		imdb?: string;
	};
}

export interface SearchFilters {
	genres?: string[];
	countries?: string[];
	decades?: string[];
	moods?: string[];
	excludeIds?: string[];
	limit?: number;
}

export interface AvailableFilters {
	genres: string[];
	countries: string[];
	decades: string[];
	moods: string[];
}

export interface CatalogProvider {
	search(query: string, filters?: SearchFilters): Promise<CatalogTitle[]>;
	getById(id: string): Promise<CatalogTitle | null>;
	getByIds(ids: string[]): Promise<CatalogTitle[]>;
	getRandom(filters?: SearchFilters, count?: number): Promise<CatalogTitle[]>;
	getAvailableFilters(): Promise<AvailableFilters>;
	getAllTitles(): Promise<CatalogTitle[]>;
}
