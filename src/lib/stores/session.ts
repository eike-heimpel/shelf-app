/**
 * Session Store
 *
 * Thin wrapper around the engine. Manages store wiring only.
 * All logic lives in src/lib/engine/.
 */

import { writable, get } from 'svelte/store';
import type { Session, Prompt, Result, HistoryEntry, EngineMemory, ShelfTitleStats, ShelfId } from '$lib/types';
import { titlesStore } from './titles';
import { userStateStore, shelvesStore, snapshotsStore, appendHistory, interruptedSessionStore, userProfileStore } from './user';
import { ratingsStore } from './ratings';
import {
	memoryStore,
	recordPairSeen,
	recordTitleFatigue,
	recordDiscoveryCleared
} from './memory';
import { uiStateStore, incrementGreatestSessionCount, incrementFavoritesSessionCount } from './ui';
import { historyStore } from './user';
import { updateStatsInArray } from '$lib/engine/glicko';
import {
	composeSession,
	createContext,
	generatePrompt,
	applyResult,
	isComplete,
	canUndo as engineCanUndo,
	createSnapshot,
	applyDeltaToState,
	buildCatalogMap,
	type EngineState,
	type SessionContext,
	type StateDelta,
	SystemRNG,
	applyProfileDelta
} from '$lib/engine';
import { type ComposeSessionOptions } from '$lib/engine/composer';
import { computeAvgRD } from '$lib/engine/session-selector';
import { computeDiscoveryYield } from '$lib/engine/discovery-yield';
import { config } from '$lib/engine/config';

function generateId(): string {
	return Math.random().toString(36).substring(2, 15);
}

type UndoSnapshot = {
	engineState: EngineState;
	contextIndex: number;
	prompt: Prompt;
} | null;

type SessionStore = {
	activeSession: Session | null;
	currentPrompt: Prompt | null;
	isComplete: boolean;
	canUndo: boolean;
};

const initialState: SessionStore = {
	activeSession: null,
	currentPrompt: null,
	isComplete: false,
	canUndo: false
};

// Session context lives outside store (not serializable)
let engineContext: SessionContext | null = null;
let currentEngineState: EngineState | null = null;
let undoSnapshot: UndoSnapshot = null;
let initialShelves: Array<{ id: string; orderedTitleIds: string[] }> | null = null;
let currentSessionShelfId: ShelfId = 'favorites';
let sessionWatchlistCount = 0;

/**
 * Complete a session: create snapshot, update stores, clean up.
 * Returns the final SessionStore state.
 */
function completeSession(updatedSession: Session): SessionStore {
	updatedSession.endedAt = Date.now();

	// Create and save snapshot
	const finalShelves = currentEngineState!.shelves.map((s) => ({
		id: s.id,
		orderedTitleIds: [...s.orderedTitleIds]
	}));
	const snapshot = createSnapshot(
		updatedSession.id,
		currentSessionShelfId,
		engineContext!,
		initialShelves ?? [],
		finalShelves
	);
	if (sessionWatchlistCount > 0) {
		snapshot.watchlistCount = sessionWatchlistCount;
	}

	// Check if catalog exhaustion notification should be shown
	const uiState = get(uiStateStore);
	if (
		currentSessionShelfId === 'favorites' &&
		!uiState.catalogExhaustedNotificationShown &&
		currentEngineState
	) {
		const unratedCount = currentEngineState.userStates.filter(
			(s) => s.state === 'unrated'
		).length;
		const catalogSize = currentEngineState.catalogTitleIds.length;
		const discoveryYield = computeDiscoveryYield(
			unratedCount,
			catalogSize,
			currentEngineState.memory.smoothedBadRate
		);

		if (discoveryYield < config.discoveryYield.notificationThreshold) {
			snapshot.showCatalogExhaustedMessage = true;
			uiStateStore.update((s) => ({ ...s, catalogExhaustedNotificationShown: true }));
		}
	}

	snapshotsStore.update((snaps) => [snapshot, ...snaps]);

	// Clear interrupted session flag (completed normally)
	interruptedSessionStore.set(null);

	// Increment session count for the completed shelf
	if (currentSessionShelfId === 'greatest') {
		incrementGreatestSessionCount();
	} else if (currentSessionShelfId === 'favorites') {
		incrementFavoritesSessionCount();
	}

	// Clean up
	engineContext = null;
	currentEngineState = null;
	undoSnapshot = null;
	initialShelves = null;
	sessionWatchlistCount = 0;

	return {
		activeSession: updatedSession,
		currentPrompt: null,
		isComplete: true,
		canUndo: false
	};
}

/**
 * Get current engine state from stores.
 */
function getEngineState(): EngineState {
	const titles = get(titlesStore);
	return {
		userStates: get(userStateStore),
		shelves: get(shelvesStore),
		catalogTitleIds: titles.map((t) => t.id),
		ratings: get(ratingsStore),
		memory: get(memoryStore),
		catalog: buildCatalogMap(titles),
		profile: get(userProfileStore)
	};
}

/**
 * Apply a state delta to the persistent stores.
 */
function applyDeltaToStores(delta: StateDelta) {
	// Apply user state changes
	if (delta.userStateChanges.length > 0) {
		userStateStore.update((states) => {
			let newStates = [...states];
			for (const change of delta.userStateChanges) {
				const idx = newStates.findIndex((s) => s.titleId === change.titleId);
				if (idx >= 0) {
					newStates[idx] = change;
				} else {
					newStates.push(change);
				}
			}
			return newStates;
		});
	}

	// Apply shelf changes
	if (delta.shelfChanges.length > 0) {
		shelvesStore.update((shelves) => {
			let newShelves = [...shelves];
			for (const change of delta.shelfChanges) {
				const idx = newShelves.findIndex((s) => s.id === change.shelfId);
				if (idx >= 0) {
					newShelves[idx] = {
						...newShelves[idx],
						orderedTitleIds: change.orderedTitleIds,
						updatedAt: Date.now()
					};
				}
			}
			return newShelves;
		});
	}

	// Apply rating changes
	if (delta.ratingChanges && delta.ratingChanges.length > 0) {
		ratingsStore.update((ratings) => {
			let newRatings = [...ratings];
			for (const change of delta.ratingChanges!) {
				newRatings = updateStatsInArray(newRatings, change);
			}
			return newRatings;
		});
	}

	// Apply memory changes
	if (delta.memoryChanges) {
		memoryStore.update((memory) => {
			let newMemory = { ...memory };
			const now = Date.now();

			if (delta.memoryChanges!.pairSeen) {
				const { shelfId, idA, idB } = delta.memoryChanges!.pairSeen;
				newMemory = recordPairSeen(newMemory, shelfId, idA, idB, now);
			}

			if (delta.memoryChanges!.titleFatigue) {
				for (const { shelfId, titleId } of delta.memoryChanges!.titleFatigue) {
					newMemory = recordTitleFatigue(newMemory, shelfId, titleId);
				}
			}

			if (delta.memoryChanges!.discoveryCleared) {
				newMemory = recordDiscoveryCleared(newMemory, delta.memoryChanges!.discoveryCleared);
			}

			if (delta.memoryChanges!.smoothedBadRate !== undefined) {
				newMemory = { ...newMemory, smoothedBadRate: delta.memoryChanges!.smoothedBadRate };
			}

			return newMemory;
		});
	}

	// Apply profile delta
	if (delta.profileDelta) {
		userProfileStore.update((profile) => applyProfileDelta(profile, delta.profileDelta!));
	}
}

function createSessionStore() {
	const { subscribe, set, update } = writable<SessionStore>(initialState);

	return {
		subscribe,

		startSession: (targetShelfId: ShelfId = 'favorites', options?: { discoveryOnly?: boolean; bandRestricted?: { bandStart: number; bandEnd: number } }) => {
			// Mark session as in progress (for interrupted session detection)
			interruptedSessionStore.set({ startedAt: Date.now() });

			// Track current session's shelf
			currentSessionShelfId = targetShelfId;
			sessionWatchlistCount = 0;

			// Get current state
			currentEngineState = getEngineState();

			// Save initial shelves for snapshot calculation
			initialShelves = currentEngineState.shelves.map((s) => ({
				id: s.id,
				orderedTitleIds: [...s.orderedTitleIds]
			}));

			const rng = new SystemRNG();

			const uiState = get(uiStateStore);

			// Compute favorites-specific options for confidence push
			const favoritesShelf = currentEngineState.shelves.find((s) => s.id === 'favorites');
			const favoritesTitleIds = favoritesShelf?.orderedTitleIds ?? [];
			const favoritesAvgRD = computeAvgRD(
				'favorites',
				favoritesTitleIds,
				currentEngineState.ratings,
				currentEngineState.userStates
			);
			const composeOptions: ComposeSessionOptions = {
				greatestSessionCount: uiState.greatestSessionCount,
				greatestAbComparisonsCount: uiState.greatestAbComparisonsCount,
				favoritesSessionCount: uiState.favoritesSessionCount,
				avgRD: favoritesAvgRD,
				discoveryOnly: options?.discoveryOnly,
				bandRestricted: options?.bandRestricted
			};

			// Compose session plan
			const plan = composeSession(currentEngineState, rng, targetShelfId, composeOptions);

			// Create engine context
			engineContext = createContext(plan, rng);

			// Generate first prompt
			const prompt = generatePrompt(currentEngineState, engineContext);

			// Create session record
			const session: Session = {
				id: generateId(),
				kind: 'blended',
				shelfId: targetShelfId,
				prompts: prompt ? [prompt] : [],
				results: [],
				startedAt: Date.now()
			};

			undoSnapshot = null;

			set({
				activeSession: session,
				currentPrompt: prompt,
				isComplete: prompt === null,
				canUndo: false
			});
		},

		submitResult: (result: Result) => {
			update((store) => {
				if (!store.activeSession || !engineContext || !currentEngineState || !store.currentPrompt) {
					return store;
				}

				// Save undo snapshot before applying
				undoSnapshot = {
					engineState: { ...currentEngineState },
					contextIndex: engineContext.currentIndex,
					prompt: store.currentPrompt
				};

				// Apply result via engine
				const delta = applyResult(currentEngineState, engineContext, store.currentPrompt, result);

				// Apply delta to persistent stores
				applyDeltaToStores(delta);

				// Log to history (append-only)
				const historyEntry: HistoryEntry = { ...result, timestamp: Date.now() };
				appendHistory(historyEntry);

				// Update local engine state for next prompt generation
				currentEngineState = applyDeltaToState(currentEngineState, delta);

				// Update session record
				const updatedSession = { ...store.activeSession };
				updatedSession.results = [...updatedSession.results, result];

				// Check if complete
				if (isComplete(engineContext)) {
					return completeSession(updatedSession);
				}

				// Generate next prompt
				const nextPrompt = generatePrompt(currentEngineState, engineContext);

				if (!nextPrompt) {
					return completeSession(updatedSession);
				}

				updatedSession.prompts = [...updatedSession.prompts, nextPrompt];

				return {
					...store,
					activeSession: updatedSession,
					currentPrompt: nextPrompt,
					canUndo: engineCanUndo(engineContext)
				};
			});
		},

		undoResult: () => {
			update((store) => {
				if (!undoSnapshot || !engineContext || !store.activeSession) {
					return store;
				}

				// Restore engine state from snapshot
				currentEngineState = undoSnapshot.engineState;
				engineContext.currentIndex = undoSnapshot.contextIndex;
				engineContext.results.pop();
				engineContext.deltas.pop();

				// Restore persistent stores from snapshot
				userStateStore.set(undoSnapshot.engineState.userStates);
				shelvesStore.set(undoSnapshot.engineState.shelves);
				ratingsStore.set(undoSnapshot.engineState.ratings);
				memoryStore.set(undoSnapshot.engineState.memory);
				userProfileStore.set(undoSnapshot.engineState.profile);

				// Update session record
				const updatedSession = { ...store.activeSession };
				updatedSession.results = updatedSession.results.slice(0, -1);
				updatedSession.prompts = updatedSession.prompts.slice(0, -1);

				// Clear undo snapshot (single-step undo only)
				const restoredPrompt = undoSnapshot.prompt;
				undoSnapshot = null;

				return {
					...store,
					activeSession: updatedSession,
					currentPrompt: restoredPrompt,
					canUndo: false
				};
			});
		},

		reset: () => {
			engineContext = null;
			currentEngineState = null;
			undoSnapshot = null;
			initialShelves = null;
			sessionWatchlistCount = 0;
			set(initialState);
		}
	};
}

export const sessionStore = createSessionStore();

export function incrementSessionWatchlistCount(): void {
	sessionWatchlistCount++;
}

export function decrementSessionWatchlistCount(): void {
	if (sessionWatchlistCount > 0) {
		sessionWatchlistCount--;
	}
}
