import { get } from 'svelte/store';
import type { DiscoveryOutcome, HistoryEntry, Shelf, Snapshot, TitleState, UserProfile, UserTitleState } from '$lib/types';
import { createPersistedStore } from '$lib/storage';
import { memoryStore, recordDiscoveryCleared } from './memory';
import { titlesStore } from './titles';
import {
	createDiscoveryStateDelta,
	createShelfRemovalDelta,
	createDiscoveryHistoryEntry,
} from '$lib/actions/seenState';
import { extractFeatures, updateProfileForShelfAdd, updateProfileForShelfReject } from '$lib/engine/features';

export const userStateStore = createPersistedStore<UserTitleState[]>('shelf_user_state', []);

export const userProfileStore = createPersistedStore<UserProfile>('shelf_user_profile', {
	seenCounts: {},
	unseenCounts: {},
	shelfAddCounts: {},
	shelfRejectCounts: {}
});

const defaultShelves: Shelf[] = [
	{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: Date.now() },
	{ id: 'greatest', name: 'Greatest', orderedTitleIds: [], updatedAt: Date.now() }
];

export const shelvesStore = createPersistedStore<Shelf[]>('shelf_shelves', defaultShelves);

export const snapshotsStore = createPersistedStore<Snapshot[]>('shelf_snapshots', []);

// History is append-only and survives reset
export const historyStore = createPersistedStore<HistoryEntry[]>('shelf_history', []);

// Online search setting - can be toggled on/off freely
export const onlineSearchEnabledStore = createPersistedStore<boolean>(
	'shelf_online_search_enabled',
	false
);

// Tracks if user has ever accepted the online search disclosure (one-time flag)
export const hasAcceptedOnlineSearchDisclosureStore = createPersistedStore<boolean>(
	'shelf_has_accepted_online_search_disclosure',
	false
);

// Migration: If user had previously accepted the old disclosure, migrate to new structure
if (typeof window !== 'undefined') {
	const oldValue = localStorage.getItem('shelf_online_search_disclosure');
	if (oldValue === 'true') {
		const currentEnabled = localStorage.getItem('shelf_online_search_enabled');
		const currentAccepted = localStorage.getItem('shelf_has_accepted_online_search_disclosure');

		// Only migrate if new keys don't exist yet
		if (currentEnabled === null && currentAccepted === null) {
			hasAcceptedOnlineSearchDisclosureStore.set(true);
			onlineSearchEnabledStore.set(true);
		}
	}
}

// Tracks if a session was started but not completed (for showing reassurance banner)
export const interruptedSessionStore = createPersistedStore<{ startedAt: number } | null>(
	'shelf_interrupted_session',
	null
);

export function appendHistory(entry: HistoryEntry): void {
	historyStore.update((entries) => [...entries, entry]);
}

/**
 * Apply a discovery outcome from discovery card or title actions.
 * Handles state update, optional shelf removal, history logging, and memory update.
 *
 * @param titleId - Title to update
 * @param outcome - Discovery outcome ('shelved' | 'rejected_seen' | 'watchlist' | 'rejected_unseen')
 * @param removeFromShelves - If true, also removes from all shelves (for state transitions that invalidate shelf membership)
 */
export function applyDiscoveryOutcome(
	titleId: string,
	outcome: DiscoveryOutcome,
	removeFromShelves: boolean = false
): void {
	const timestamp = Date.now();

	// Apply state change delta
	const stateDelta = createDiscoveryStateDelta(titleId, outcome, timestamp);

	// Update user state
	userStateStore.update((states) => {
		const idx = states.findIndex((s) => s.titleId === titleId);
		if (idx >= 0) {
			const newStates = [...states];
			newStates[idx] = stateDelta.userStateChanges[0];
			return newStates;
		}
		return [...states, stateDelta.userStateChanges[0]];
	});

	// Remove from shelves if requested
	if (removeFromShelves) {
		const shelves = get(shelvesStore);
		const shelfDelta = createShelfRemovalDelta(titleId, shelves);

		if (shelfDelta.shelfChanges.length > 0) {
			shelvesStore.update((shelves) => {
				let newShelves = [...shelves];
				for (const change of shelfDelta.shelfChanges) {
					const idx = newShelves.findIndex((s) => s.id === change.shelfId);
					if (idx >= 0) {
						newShelves[idx] = {
							...newShelves[idx],
							orderedTitleIds: change.orderedTitleIds,
							updatedAt: timestamp,
						};
					}
				}
				return newShelves;
			});
		}
	}

	// Update user profile for personalized discovery selection
	if (outcome === 'shelved' || outcome === 'rejected_seen') {
		const titles = get(titlesStore);
		const title = titles.find((t) => t.id === titleId);
		if (title) {
			const features = extractFeatures(title);
			if (outcome === 'shelved') {
				userProfileStore.update((profile) => updateProfileForShelfAdd(profile, features));
			} else {
				userProfileStore.update((profile) => updateProfileForShelfReject(profile, features));
			}
		}
	}
	// Note: 'watchlist' and 'rejected_unseen' produce no profile signal per spec

	// Update memory (discovery cooldown)
	memoryStore.update((memory) => recordDiscoveryCleared(memory, titleId));

	// Log to history
	const historyEntry = createDiscoveryHistoryEntry(titleId, outcome, timestamp);
	appendHistory(historyEntry);
}

/**
 * Add a title to the watchlist.
 */
export function addToWatchlist(titleId: string): void {
	const timestamp = Date.now();
	userStateStore.update((states) => {
		const idx = states.findIndex((s) => s.titleId === titleId);
		if (idx >= 0) {
			const newStates = [...states];
			newStates[idx] = {
				...newStates[idx],
				state: 'watchlist',
				watchlist: true,
				watchlistedAt: timestamp
			};
			return newStates;
		}
		return [
			...states,
			{
				titleId,
				state: 'watchlist',
				watchlist: true,
				watchlistedAt: timestamp
			}
		];
	});
}

/**
 * Remove a title from the watchlist.
 */
export function removeFromWatchlist(titleId: string): void {
	userStateStore.update((states) => {
		const idx = states.findIndex((s) => s.titleId === titleId);
		if (idx >= 0) {
			const newStates = [...states];
			newStates[idx] = {
				...newStates[idx],
				watchlist: false
			};
			return newStates;
		}
		return states;
	});
}

const NOTE_MAX_LENGTH = 240;

/**
 * Normalize note text: trim, replace newlines with space, enforce max length.
 * Returns null for empty strings.
 */
function normalizeNote(text: string): string | null {
	const normalized = text.replace(/\n/g, ' ').trim();
	if (normalized === '') return null;
	return normalized.slice(0, NOTE_MAX_LENGTH);
}

/**
 * Update or clear the note for a title.
 * Pass null or empty string to clear.
 */
export function updateNote(titleId: string, note: string | null): void {
	const timestamp = Date.now();
	const normalizedNote = note === null ? null : normalizeNote(note);

	userStateStore.update((states) => {
		const idx = states.findIndex((s) => s.titleId === titleId);
		if (idx >= 0) {
			const newStates = [...states];
			newStates[idx] = {
				...newStates[idx],
				note: normalizedNote,
				noteUpdatedAt: timestamp
			};
			return newStates;
		}
		// Create new entry if title doesn't exist yet
		return [
			...states,
			{
				titleId,
				state: 'unrated',
				note: normalizedNote,
				noteUpdatedAt: timestamp
			}
		];
	});
}

/**
 * Get array of title IDs that are shelved.
 */
export function getShelvedTitleIds(): string[] {
	return get(userStateStore)
		.filter((s) => s.state === 'shelved')
		.map((s) => s.titleId);
}

/**
 * Get count of shelved titles.
 */
export function getShelvedCount(): number {
	return get(userStateStore).filter((s) => s.state === 'shelved').length;
}

/**
 * Check if a specific title is shelved.
 */
export function isTitleShelved(titleId: string): boolean {
	return get(userStateStore).find((s) => s.titleId === titleId)?.state === 'shelved';
}
