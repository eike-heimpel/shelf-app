/**
 * Discovery State Actions
 *
 * Pure functions for discovery state changes outside session context.
 * Used by TitleActionsSheet for standalone discovery changes.
 */

import type { DiscoveryOutcome, Shelf, ShelfId, HistoryEntry } from '$lib/types';
import type { StateDelta } from '$lib/engine/types';
import { emptyDelta } from '$lib/engine/types';

/**
 * Create delta for a discovery state change.
 * Does NOT handle shelf removal—caller must check and confirm separately.
 */
export function createDiscoveryStateDelta(
	titleId: string,
	outcome: DiscoveryOutcome,
	timestamp: number
): StateDelta {
	const delta = emptyDelta();
	delta.userStateChanges.push({
		titleId,
		state: outcome, // DiscoveryOutcome is a subset of TitleState
		lastTouchedAt: timestamp,
		...(outcome === 'watchlist' && {
			watchlist: true,
			watchlistedAt: timestamp
		})
	});
	delta.memoryChanges = {
		discoveryCleared: titleId,
	};
	return delta;
}

/**
 * Check which shelves contain a title in their orderedTitleIds.
 * Returns array of { shelfId, name } for affected shelves.
 */
export function getTitleShelfPresence(
	titleId: string,
	shelves: Shelf[]
): { shelfId: ShelfId; name: string }[] {
	return shelves
		.filter((shelf) => shelf.orderedTitleIds.includes(titleId))
		.map((shelf) => ({ shelfId: shelf.id, name: shelf.name }));
}

/**
 * Create delta to remove a title from all shelves' orderedTitleIds.
 * Ratings/RD are preserved for potential restoration.
 */
export function createShelfRemovalDelta(
	titleId: string,
	shelves: Shelf[]
): StateDelta {
	const delta = emptyDelta();

	for (const shelf of shelves) {
		if (shelf.orderedTitleIds.includes(titleId)) {
			delta.shelfChanges.push({
				shelfId: shelf.id,
				orderedTitleIds: shelf.orderedTitleIds.filter((id) => id !== titleId),
			});
		}
	}

	return delta;
}

/**
 * Create history entry for a discovery outcome.
 */
export function createDiscoveryHistoryEntry(
	titleId: string,
	outcome: DiscoveryOutcome,
	timestamp: number = Date.now()
): HistoryEntry {
	return {
		kind: 'discovery',
		titleId,
		outcome,
		timestamp,
	};
}

/**
 * Check if a state change requires a removal warning.
 * Returns true if changing from 'shelved' to a non-shelf state
 * and the title is present on at least one shelf.
 */
export function requiresRemovalWarning(
	currentState: DiscoveryOutcome | 'unrated' | undefined,
	newOutcome: DiscoveryOutcome,
	titleId: string,
	shelves: Shelf[]
): boolean {
	if (currentState !== 'shelved') return false;
	if (newOutcome === 'shelved') return false;
	return getTitleShelfPresence(titleId, shelves).length > 0;
}
