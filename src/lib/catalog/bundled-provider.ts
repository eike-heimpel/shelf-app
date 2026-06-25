import type { CatalogProvider, CatalogTitle, SearchFilters, AvailableFilters } from './types';
import catalogData from './data/movies.json';

const titles: CatalogTitle[] = catalogData as CatalogTitle[];

function matchesFilters(title: CatalogTitle, filters?: SearchFilters): boolean {
	if (!filters) return true;

	if (filters.genres?.length) {
		if (!filters.genres.some((g) => title.genres.includes(g))) return false;
	}
	if (filters.countries?.length) {
		if (!filters.countries.some((c) => title.countries.includes(c))) return false;
	}
	if (filters.decades?.length) {
		if (!filters.decades.includes(title.decade)) return false;
	}
	if (filters.moods?.length) {
		if (!filters.moods.some((m) => title.moods.includes(m))) return false;
	}
	if (filters.excludeIds?.length) {
		if (filters.excludeIds.includes(title.id)) return false;
	}

	return true;
}

function searchScore(title: CatalogTitle, query: string): number {
	const q = query.toLowerCase();
	const name = title.name.toLowerCase();

	if (name === q) return 100;
	if (name.startsWith(q)) return 80;
	if (name.includes(q)) return 60;

	const words = name.split(/\s+/);
	if (words.some((w) => w.startsWith(q))) return 40;

	return 0;
}

function shuffleArray<T>(array: T[]): T[] {
	const result = [...array];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
}

export class BundledCatalogProvider implements CatalogProvider {
	async search(query: string, filters?: SearchFilters): Promise<CatalogTitle[]> {
		const q = query.trim();
		if (!q) {
			const filtered = titles.filter((t) => matchesFilters(t, filters));
			return filtered.slice(0, filters?.limit ?? 20);
		}

		const results = titles
			.map((t) => ({ title: t, score: searchScore(t, q) }))
			.filter((r) => r.score > 0 && matchesFilters(r.title, filters))
			.sort((a, b) => b.score - a.score)
			.map((r) => r.title);

		return results.slice(0, filters?.limit ?? 20);
	}

	async getById(id: string): Promise<CatalogTitle | null> {
		return titles.find((t) => t.id === id) ?? null;
	}

	async getByIds(ids: string[]): Promise<CatalogTitle[]> {
		const idSet = new Set(ids);
		return titles.filter((t) => idSet.has(t.id));
	}

	async getRandom(filters?: SearchFilters, count = 10): Promise<CatalogTitle[]> {
		const filtered = titles.filter((t) => matchesFilters(t, filters));
		const shuffled = shuffleArray(filtered);
		return shuffled.slice(0, count);
	}

	async getAvailableFilters(): Promise<AvailableFilters> {
		const genres = new Set<string>();
		const countries = new Set<string>();
		const decades = new Set<string>();
		const moods = new Set<string>();

		for (const title of titles) {
			title.genres.forEach((g) => genres.add(g));
			title.countries.forEach((c) => countries.add(c));
			decades.add(title.decade);
			title.moods.forEach((m) => moods.add(m));
		}

		return {
			genres: [...genres].sort(),
			countries: [...countries].sort(),
			decades: [...decades].sort(),
			moods: [...moods].sort()
		};
	}

	async getAllTitles(): Promise<CatalogTitle[]> {
		return [...titles];
	}
}
