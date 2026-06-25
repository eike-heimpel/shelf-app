import type { Title } from '$lib/types';
import type { SearchResult } from './types';
import { PUBLIC_API_URL, PUBLIC_API_KEY } from '$env/static/public';

const API_BASE = PUBLIC_API_URL || 'http://localhost:8080';
const API_KEY = PUBLIC_API_KEY || '';
const TIMEOUT_MS = 10000;

export async function searchMovies(query: string): Promise<SearchResult> {
	const trimmed = query.trim();
	if (!trimmed) {
		return { ok: true, results: [] };
	}

	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

	try {
		const url = `${API_BASE}/search?q=${encodeURIComponent(trimmed)}`;
		const headers: Record<string, string> = { Accept: 'application/json' };
		if (API_KEY) {
			headers['X-API-Key'] = API_KEY;
		}
		const response = await fetch(url, {
			headers,
			signal: controller.signal
		});

		if (!response.ok) {
			return { ok: false, error: 'network' };
		}

		const data = await response.json();
		const results: Title[] = data.results.map((m: Record<string, unknown>) => ({
			id: m.id || m._id,
			name: m.name,
			year: m.year,
			genres: m.genres || [],
			countries: m.countries || [],
			decade: m.decade,
			popularity: m.popularity,
			externalIds: m.external_ids || m.externalIds
		}));

		return { ok: true, results };
	} catch (err) {
		if (err instanceof Error && err.name === 'AbortError') {
			return { ok: false, error: 'timeout' };
		}
		return { ok: false, error: 'network' };
	} finally {
		clearTimeout(timeoutId);
	}
}
