import type { Title } from '$lib/types';

export type SearchResult =
	| { ok: true; results: Title[] }
	| { ok: false; error: 'network' | 'timeout' };
