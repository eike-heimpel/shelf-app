/**
 * Ratings Store
 *
 * Persists ShelfTitleStats for Glicko-lite ratings per shelf-title.
 */

import type { ShelfTitleStats } from '$lib/types';
import { createPersistedStore } from '$lib/storage';

export const ratingsStore = createPersistedStore<ShelfTitleStats[]>(
	'shelf_ratings',
	[]
);
