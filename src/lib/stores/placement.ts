/**
 * Placement Store
 *
 * Lightweight store for placement mini-runs.
 * Supports single-step undo like full sessions.
 */

import { writable, get } from 'svelte/store';
import type { ShelfId, HistoryEntry } from '$lib/types';
import type { ABPrompt, ABResult, EngineState, StateDelta } from '$lib/engine/types';
import type { PlacementContext } from '$lib/engine/placement';
import {
	createPlacementContext,
	generateFocusedComparison,
	applyPlacementResult,
	isPlacementComplete,
	shouldExtend,
	getFocusStats,
} from '$lib/engine/placement';
import { DEFAULT_ENGINE_CONFIG } from '$lib/engine/config';
import { SystemRNG } from '$lib/engine/rng';
import { buildCatalogMap } from '$lib/engine/types';
import { titlesStore } from './titles';
import { userStateStore, shelvesStore, appendHistory, historyStore, userProfileStore } from './user';
import { ratingsStore } from './ratings';
import { memoryStore, recordPairSeen, recordTitleFatigue } from './memory';
import { updateStatsInArray } from '$lib/engine/glicko';
import { applyProfileDelta } from '$lib/engine/features';

export type PlacementState = {
	active: boolean;
	focusTitleId: string | null;
	shelfId: ShelfId | null;
	currentPrompt: ABPrompt | null;
	progress: { current: number; total: number };
	isComplete: boolean;
	canUndo: boolean;
};

const initialState: PlacementState = {
	active: false,
	focusTitleId: null,
	shelfId: null,
	currentPrompt: null,
	progress: { current: 0, total: 0 },
	isComplete: false,
	canUndo: false,
};

// Context lives outside store (not serializable)
let placementContext: PlacementContext | null = null;
let currentEngineState: EngineState | null = null;

// Undo snapshot for single-step undo
type UndoSnapshot = {
	engineState: EngineState;
	placementContext: PlacementContext;
	storeState: PlacementState;
};
let undoSnapshot: UndoSnapshot | null = null;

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
		profile: get(userProfileStore),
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
						updatedAt: Date.now(),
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

			return newMemory;
		});
	}

	// Apply profile delta (placement is A/B only, but included for consistency)
	if (delta.profileDelta) {
		userProfileStore.update((profile) => applyProfileDelta(profile, delta.profileDelta!));
	}
}

/**
 * Apply delta to local engine state for next prompt generation.
 */
function applyDeltaToEngineState(state: EngineState, delta: StateDelta): EngineState {
	let newState = { ...state };

	// Apply user state changes
	if (delta.userStateChanges.length > 0) {
		newState.userStates = [...state.userStates];
		for (const change of delta.userStateChanges) {
			const idx = newState.userStates.findIndex((s) => s.titleId === change.titleId);
			if (idx >= 0) {
				newState.userStates[idx] = change;
			} else {
				newState.userStates.push(change);
			}
		}
	}

	// Apply shelf changes
	if (delta.shelfChanges.length > 0) {
		newState.shelves = [...state.shelves];
		for (const change of delta.shelfChanges) {
			const idx = newState.shelves.findIndex((s) => s.id === change.shelfId);
			if (idx >= 0) {
				newState.shelves[idx] = {
					...newState.shelves[idx],
					orderedTitleIds: change.orderedTitleIds,
					updatedAt: Date.now(),
				};
			}
		}
	}

	// Apply rating changes
	if (delta.ratingChanges && delta.ratingChanges.length > 0) {
		newState.ratings = [...state.ratings];
		for (const change of delta.ratingChanges) {
			newState.ratings = updateStatsInArray(newState.ratings, change);
		}
	}

	return newState;
}

/**
 * Restore persistent stores from an engine state snapshot.
 */
function restoreStoresFromSnapshot(snapshot: EngineState) {
	userStateStore.set(snapshot.userStates);
	shelvesStore.set(snapshot.shelves);
	ratingsStore.set(snapshot.ratings);
	memoryStore.set(snapshot.memory);
	userProfileStore.set(snapshot.profile);
}

/**
 * Remove the last history entry (for undo).
 */
function popHistory() {
	historyStore.update((entries) => entries.slice(0, -1));
}

function createPlacementStore() {
	const { subscribe, set, update } = writable<PlacementState>(initialState);

	return {
		subscribe,

		/**
		 * Start a placement mini-run for a title.
		 */
		start: (titleId: string, shelfId: ShelfId = 'favorites') => {
			undoSnapshot = null;
			currentEngineState = getEngineState();

			// Create placement context
			placementContext = createPlacementContext(
				titleId,
				shelfId,
				currentEngineState.ratings,
				DEFAULT_ENGINE_CONFIG.glicko
			);

			// Generate first prompt
			const rng = new SystemRNG();
			const prompt = generateFocusedComparison(
				currentEngineState,
				placementContext,
				DEFAULT_ENGINE_CONFIG.ab.opponent,
				DEFAULT_ENGINE_CONFIG.glicko,
				rng
			);

			if (!prompt) {
				// Can't generate prompt (not enough seen titles)
				placementContext = null;
				currentEngineState = null;
				set(initialState);
				return false;
			}

			set({
				active: true,
				focusTitleId: titleId,
				shelfId,
				currentPrompt: prompt,
				progress: { current: 0, total: placementContext.targetCount },
				isComplete: false,
				canUndo: false,
			});

			return true;
		},

		/**
		 * Submit result for current comparison.
		 */
		submitResult: (winnerId: string) => {
			update((store) => {
				if (!store.active || !placementContext || !currentEngineState || !store.currentPrompt) {
					return store;
				}

				// Save snapshot for undo (single-step only)
				undoSnapshot = {
					engineState: currentEngineState,
					placementContext: placementContext,
					storeState: store,
				};

				// Determine loser
				const loserId =
					store.currentPrompt.leftId === winnerId
						? store.currentPrompt.rightId
						: store.currentPrompt.leftId;

				const result: ABResult = {
					kind: 'compare',
					winnerId,
					loserId,
					shelfId: store.currentPrompt.shelfId,
				};

				// Apply result
				const { delta, updatedContext } = applyPlacementResult(
					currentEngineState,
					placementContext,
					store.currentPrompt,
					result,
					DEFAULT_ENGINE_CONFIG.glicko
				);

				// Apply delta to persistent stores
				applyDeltaToStores(delta);

				// Log to history
				const historyEntry: HistoryEntry = { ...result, timestamp: Date.now() };
				appendHistory(historyEntry);

				// Update local engine state
				currentEngineState = applyDeltaToEngineState(currentEngineState, delta);
				placementContext = updatedContext;

				// Check if should extend (after base count)
				if (shouldExtend(placementContext, getFocusStats(currentEngineState, placementContext))) {
					placementContext = {
						...placementContext,
						targetCount: 5,
					};
				}

				// Check if complete
				if (isPlacementComplete(placementContext)) {
					placementContext = null;
					currentEngineState = null;
					undoSnapshot = null;

					return {
						...store,
						currentPrompt: null,
						progress: { current: store.progress.total, total: store.progress.total },
						isComplete: true,
						canUndo: false,
					};
				}

				// Generate next prompt
				const rng = new SystemRNG();
				const nextPrompt = generateFocusedComparison(
					currentEngineState,
					placementContext,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					rng
				);

				if (!nextPrompt) {
					const finalProgress = placementContext.completedCount;
					const finalTotal = placementContext.targetCount;
					placementContext = null;
					currentEngineState = null;
					undoSnapshot = null;

					return {
						...store,
						currentPrompt: null,
						progress: { current: finalProgress, total: finalTotal },
						isComplete: true,
						canUndo: false,
					};
				}

				return {
					...store,
					currentPrompt: nextPrompt,
					progress: { current: placementContext.completedCount, total: placementContext.targetCount },
					canUndo: true,
				};
			});
		},

		/**
		 * Undo the last result (single-step only).
		 */
		undoResult: () => {
			if (!undoSnapshot) return;

			// Restore persistent stores from snapshot
			restoreStoresFromSnapshot(undoSnapshot.engineState);
			popHistory();

			// Restore context
			currentEngineState = undoSnapshot.engineState;
			placementContext = undoSnapshot.placementContext;

			// Restore store state with canUndo: false (can't undo twice)
			set({
				...undoSnapshot.storeState,
				canUndo: false,
			});

			undoSnapshot = null;
		},

		/**
		 * Cancel the current placement mini-run.
		 */
		cancel: () => {
			undoSnapshot = null;
			placementContext = null;
			currentEngineState = null;
			set(initialState);
		},

		/**
		 * Reset to initial state.
		 */
		reset: () => {
			undoSnapshot = null;
			placementContext = null;
			currentEngineState = null;
			set(initialState);
		},
	};
}

export const placementStore = createPlacementStore();
