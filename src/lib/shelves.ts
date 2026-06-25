/**
 * Shelf configuration and helpers.
 *
 * Centralizes shelf metadata to avoid scattered conditionals.
 * When adding a new shelf, update SHELF_META here.
 */

import type { ShelfId } from './types';

export type ShelfMeta = {
	id: ShelfId;
	name: string;
	description: string;
};

export const SHELF_META: Record<string, ShelfMeta> = {
	favorites: {
		id: 'favorites',
		name: 'Favorites',
		description: 'What you love'
	},
	greatest: {
		id: 'greatest',
		name: 'Greatest',
		description: 'What you most respect'
	}
};

export function getShelfName(shelfId: ShelfId): string {
	return SHELF_META[shelfId]?.name ?? shelfId;
}

export function getShelfDescription(shelfId: ShelfId): string {
	return SHELF_META[shelfId]?.description ?? '';
}
