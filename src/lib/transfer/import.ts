import catalogData from '../catalog/data/movies.json';
import type { ExportSchema, InternalState, ExportTitleState } from './types';
import type { Title, UserTitleState, Shelf, ShelfTitleStats, HistoryEntry, TitleState } from '../types';
import { storage } from '../storage';

const catalogIds = new Set((catalogData as Array<{ id: string }>).map((t) => t.id));

// Map export seenState to internal TitleState
function exportStateToInternal(state: ExportTitleState): TitleState {
	switch (state) {
		case 'seen':
			return 'shelved';
		case 'unseen':
			return 'rejected_unseen';
		case 'unsure':
			return 'rejected_unseen'; // Conservative choice
		case 'unrated':
			return 'unrated';
	}
}

const NOTE_MAX_LENGTH = 240;

function isCatalogTitle(titleKey: string): boolean {
	return catalogIds.has(titleKey);
}

function normalizeImportedNote(note: string | null | undefined): string | null {
	if (note === undefined || note === null) return null;
	const normalized = note.replace(/\n/g, ' ').trim();
	if (normalized === '') return null;
	return normalized.slice(0, NOTE_MAX_LENGTH);
}

export function transformToInternalState(exportData: ExportSchema): InternalState {
	// Build custom titles (titles not in catalog)
	const customTitles: Title[] = exportData.titles
		.filter((t) => !isCatalogTitle(t.titleKey))
		.map((t) => ({
			id: t.titleKey,
			name: t.fallback.name,
			year: t.fallback.year,
			externalIds: Object.keys(t.externalIds).length > 0 ? t.externalIds : undefined
		}));

	// Build user states for all titles with non-unrated state, watchlist flag, or note
	const userStates: UserTitleState[] = exportData.titles
		.filter((t) => t.user.seenState !== 'unrated' || t.user.watchlist || t.user.note)
		.map((t) => {
			const normalizedNote = normalizeImportedNote(t.user.note);
			return {
				titleId: t.titleKey,
				state: exportStateToInternal(t.user.seenState),
				lastTouchedAt: t.user.lastFogTouchedAt ? new Date(t.user.lastFogTouchedAt).getTime() : undefined,
				addedByUser: !isCatalogTitle(t.titleKey),
				watchlist: t.user.watchlist,
				watchlistedAt: t.user.watchlistedAt ? new Date(t.user.watchlistedAt).getTime() : undefined,
				note: normalizedNote,
				noteUpdatedAt: t.user.noteUpdatedAt ? new Date(t.user.noteUpdatedAt).getTime() : null
			};
		});

	// Build shelves
	const shelves: Shelf[] = exportData.shelves.map((s) => ({
		id: s.shelfId,
		name: s.label,
		orderedTitleIds: s.order,
		updatedAt: s.stats.lastUpdatedAt ? new Date(s.stats.lastUpdatedAt).getTime() : Date.now()
	}));

	// Build ratings
	const ratings: ShelfTitleStats[] = exportData.shelves.flatMap((shelf) =>
		shelf.items.map((item) => ({
			shelfId: shelf.shelfId,
			titleId: item.titleKey,
			rating: item.rating,
			rd: item.rd,
			matchesPlayed: item.matchesPlayed,
			lastComparedAt: item.lastComparedAt ? new Date(item.lastComparedAt).getTime() : null
		}))
	);

	// Build history - map import fog events to internal discovery events
	const history: HistoryEntry[] = exportData.events.map((e) => {
		if (e.type === 'fog') {
			// Map old fog result to new discovery outcome
			// 'seen' -> 'shelved' (best guess for import)
			// 'unseen' -> 'rejected_unseen'
			// 'unsure' -> 'rejected_unseen' (conservative choice)
			const outcome = e.result === 'seen' ? 'shelved' : 'rejected_unseen';
			return {
				kind: 'discovery' as const,
				titleId: e.titleKey,
				outcome: outcome as 'shelved' | 'rejected_seen' | 'watchlist' | 'rejected_unseen',
				timestamp: new Date(e.ts).getTime()
			};
		}

		// Compare event - reconstruct winnerId/loserId from left/right/winner
		const winnerId = e.winner === 'left' ? e.left : e.right;
		const loserId = e.winner === 'left' ? e.right : e.left;

		return {
			kind: 'compare' as const,
			winnerId,
			loserId,
			shelfId: e.shelfId,
			timestamp: new Date(e.ts).getTime()
		};
	});

	return { customTitles, userStates, shelves, ratings, history };
}

export async function applyImport(state: InternalState): Promise<void> {
	// Wipe all data including history
	await storage.fullReset();

	// Write each store directly to localStorage
	await storage.set('shelf_custom_titles', state.customTitles);
	await storage.set('shelf_user_state', state.userStates);
	await storage.set('shelf_shelves', state.shelves);
	await storage.set('shelf_ratings', state.ratings);
	await storage.set('shelf_history', state.history);

	// Clear other stores to defaults
	await storage.set('shelf_snapshots', []);
	await storage.set('shelf_memory', {
		pairLastSeenAt: {},
		recentTitlesQueue: {},
		discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
	});
	await storage.set('shelf_user_profile', {
		seenCounts: {},
		unseenCounts: {},
		shelfAddCounts: {},
		shelfRejectCounts: {}
	});
}
