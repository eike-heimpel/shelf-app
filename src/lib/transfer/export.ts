import { get } from 'svelte/store';
import { userStateStore, shelvesStore, historyStore } from '../stores/user';
import { ratingsStore } from '../stores/ratings';
import { customTitlesStore, titlesStore } from '../stores/titles';
import { getOrCreateDeviceId } from './device';
import type {
	ExportSchema,
	ExportTitle,
	ExportShelf,
	ExportShelfItem,
	ExportEvent,
	ExportFogEvent,
	ExportCompareEvent,
	ExportTitleState
} from './types';
import type { HistoryEntry, ShelfId, TitleState } from '../types';

const APP_VERSION = '0.2.0';

// Map internal TitleState to export seenState
function internalStateToExport(state: TitleState): ExportTitleState {
	switch (state) {
		case 'shelved':
		case 'rejected_seen':
			return 'seen';
		case 'rejected_unseen':
		case 'watchlist':
			return 'unseen';
		case 'unrated':
			return 'unrated';
	}
}

export function createExport(): ExportSchema {
	const userStates = get(userStateStore);
	const shelves = get(shelvesStore);
	const history = get(historyStore);
	const ratings = get(ratingsStore);
	const customTitles = get(customTitlesStore);
	const allTitles = get(titlesStore);

	const titleMap = new Map(allTitles.map((t) => [t.id, t]));
	const userStateMap = new Map(userStates.map((s) => [s.titleId, s]));
	const ratingsMap = new Map(ratings.map((r) => [`${r.shelfId}:${r.titleId}`, r]));

	// Collect all titleIds that need to be exported
	const titleIdsToExport = collectTitleIds(userStates, shelves, history);

	// Build titles array
	const exportTitles: ExportTitle[] = [];
	for (const titleId of titleIdsToExport) {
		const title = titleMap.get(titleId);
		if (!title) continue;

		const userState = userStateMap.get(titleId);
		const lastTouchedAt = userState?.lastTouchedAt;

		exportTitles.push({
			titleKey: titleId,
			externalIds: title.externalIds ?? {},
			fallback: {
				name: title.name,
				year: title.year
			},
			user: {
				seenState: internalStateToExport(userState?.state ?? 'unrated'),
				firstSeenAt: lastTouchedAt ? new Date(lastTouchedAt).toISOString() : null,
				lastFogTouchedAt: lastTouchedAt ? new Date(lastTouchedAt).toISOString() : null,
				watchlist: userState?.watchlist,
				watchlistedAt: userState?.watchlistedAt ? new Date(userState.watchlistedAt).toISOString() : null,
				note: userState?.note ?? null,
				noteUpdatedAt: userState?.noteUpdatedAt ? new Date(userState.noteUpdatedAt).toISOString() : null
			}
		});
	}

	// Build shelves array
	const exportShelves: ExportShelf[] = shelves.map((shelf) => {
		const comparisonsCount = countComparisonsForShelf(history, shelf.id);
		const items: ExportShelfItem[] = shelf.orderedTitleIds.map((titleId) => {
			const rating = ratingsMap.get(`${shelf.id}:${titleId}`);
			return {
				titleKey: titleId,
				rating: rating?.rating ?? 1500,
				rd: rating?.rd ?? 350,
				matchesPlayed: rating?.matchesPlayed ?? 0,
				lastComparedAt: rating?.lastComparedAt ? new Date(rating.lastComparedAt).toISOString() : null,
				activatedAt: null // Not tracked in v1
			};
		});

		return {
			shelfId: shelf.id,
			label: shelf.name,
			order: shelf.orderedTitleIds,
			stats: {
				comparisonsCount,
				lastUpdatedAt: shelf.updatedAt ? new Date(shelf.updatedAt).toISOString() : null
			},
			items
		};
	});

	// Build events array
	const exportEvents = history.map(transformHistoryEntry);

	return {
		schemaVersion: 1,
		exportedAt: new Date().toISOString(),
		app: {
			name: 'Shelf',
			appVersion: APP_VERSION
		},
		device: {
			localDeviceId: getOrCreateDeviceId()
		},
		catalog: {
			source: 'bundled'
		},
		titles: exportTitles,
		shelves: exportShelves,
		events: exportEvents
	};
}

function collectTitleIds(
	userStates: Array<{ titleId: string; state: string }>,
	shelves: Array<{ orderedTitleIds: string[] }>,
	history: HistoryEntry[]
): Set<string> {
	const ids = new Set<string>();

	// From user states (non-unrated)
	for (const state of userStates) {
		if (state.state !== 'unrated') {
			ids.add(state.titleId);
		}
	}

	// From shelves
	for (const shelf of shelves) {
		for (const id of shelf.orderedTitleIds) {
			ids.add(id);
		}
	}

	// From history
	for (const entry of history) {
		if (entry.kind === 'discovery') {
			ids.add(entry.titleId);
		} else {
			ids.add(entry.winnerId);
			ids.add(entry.loserId);
		}
	}

	return ids;
}

function countComparisonsForShelf(history: HistoryEntry[], shelfId: ShelfId): number {
	return history.filter((e) => e.kind === 'compare' && e.shelfId === shelfId).length;
}

// Map internal DiscoveryOutcome to export fog result
function outcomeToFogResult(outcome: string): 'seen' | 'unseen' | 'unsure' {
	switch (outcome) {
		case 'shelved':
		case 'rejected_seen':
			return 'seen';
		case 'rejected_unseen':
		case 'watchlist':
			return 'unseen';
		default:
			return 'unsure';
	}
}

function transformHistoryEntry(entry: HistoryEntry): ExportEvent {
	const eventId = crypto.randomUUID();

	if (entry.kind === 'discovery') {
		return {
			eventId,
			type: 'fog',
			ts: new Date(entry.timestamp).toISOString(),
			titleKey: entry.titleId,
			result: outcomeToFogResult(entry.outcome)
		} satisfies ExportFogEvent;
	}

	// Compare event - canonicalize left/right by sorting IDs
	const [left, right] =
		entry.winnerId < entry.loserId ? [entry.winnerId, entry.loserId] : [entry.loserId, entry.winnerId];
	const winner: 'left' | 'right' = entry.winnerId === left ? 'left' : 'right';

	return {
		eventId,
		type: 'compare',
		ts: new Date(entry.timestamp).toISOString(),
		shelfId: entry.shelfId,
		left,
		right,
		winner
	} satisfies ExportCompareEvent;
}
