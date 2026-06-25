import type { Title } from '$lib/types';
import { derived } from 'svelte/store';
import { createPersistedStore } from '$lib/storage';
import catalogData from '$lib/catalog/data/movies.json';

const catalogTitles: Title[] = catalogData as Title[];

export const customTitlesStore = createPersistedStore<Title[]>('shelf_custom_titles', []);

export const titlesStore = derived([customTitlesStore], ([$customTitles]) => {
	return [...catalogTitles, ...$customTitles];
});
