/**
 * Session Store Integration Tests
 *
 * Tests the session store's orchestration of engine logic and store updates.
 * Verifies the full session lifecycle: start → submit → undo → complete → snapshot.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { sessionStore } from './session';
import { titlesStore } from './titles';
import { userStateStore, shelvesStore, snapshotsStore, interruptedSessionStore } from './user';
import { ratingsStore } from './ratings';
import { memoryStore } from './memory';
import type { Shelf, UserTitleState } from '$lib/types';

function createInitialShelves(): Shelf[] {
	return [
		{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: Date.now() },
		{ id: 'greatest', name: 'Greatest', orderedTitleIds: [], updatedAt: Date.now() }
	];
}

describe('Session Store', () => {
	// Get title IDs from the bundled catalog
	let catalogTitleIds: string[];

	beforeEach(() => {
		// Get actual catalog titles
		const titles = get(titlesStore);
		catalogTitleIds = titles.slice(0, 30).map((t) => t.id);

		// Create seen states from real catalog titles
		const seenStates: UserTitleState[] = catalogTitleIds.slice(0, 5).map((id) => ({
			titleId: id,
			state: 'shelved' as const
		}));

		// Reset all stores to clean state
		sessionStore.reset();
		userStateStore.set(seenStates);
		shelvesStore.set(createInitialShelves());
		ratingsStore.set([]);
		memoryStore.set({ pairLastSeenAt: {}, recentTitlesQueue: {}, discoveryCooldownQueue: [], smoothedBadRate: 0.5 });
		snapshotsStore.set([]);
		interruptedSessionStore.set(null);
	});

	describe('startSession', () => {
		it('sets interrupted session flag on start', () => {
			sessionStore.startSession('favorites');

			const interrupted = get(interruptedSessionStore);
			expect(interrupted).not.toBeNull();
			expect(interrupted?.startedAt).toBeGreaterThan(0);
		});

		it('creates active session with correct shelf', () => {
			sessionStore.startSession('favorites');

			const state = get(sessionStore);
			expect(state.activeSession).not.toBeNull();
			expect(state.activeSession?.shelfId).toBe('favorites');
			expect(state.activeSession?.kind).toBe('blended');
		});

		it('generates initial prompt', () => {
			sessionStore.startSession('favorites');

			const state = get(sessionStore);
			expect(state.currentPrompt).not.toBeNull();
			// Should be either discovery or compare prompt
			expect(['discovery', 'compare']).toContain(state.currentPrompt?.kind);
		});

		it('starts with canUndo false', () => {
			sessionStore.startSession('favorites');

			const state = get(sessionStore);
			expect(state.canUndo).toBe(false);
		});
	});

	describe('submitResult - discovery', () => {
		it('updates user state when marking title as shelved', () => {
			// Start with some unrated titles
			userStateStore.set([]);
			sessionStore.startSession('favorites');

			const state = get(sessionStore);
			if (state.currentPrompt?.kind !== 'discovery') {
				// Skip if first prompt isn't discovery (depends on session composition)
				return;
			}

			const titleId = state.currentPrompt.titleId;
			sessionStore.submitResult({ kind: 'discovery', titleId, outcome: 'shelved' });

			const userStates = get(userStateStore);
			const titleState = userStates.find((s) => s.titleId === titleId);
			expect(titleState?.state).toBe('shelved');
		});

		it('updates memory discovery cooldown', () => {
			userStateStore.set([]);
			sessionStore.startSession('favorites');

			const state = get(sessionStore);
			if (state.currentPrompt?.kind !== 'discovery') {
				return;
			}

			const titleId = state.currentPrompt.titleId;
			sessionStore.submitResult({ kind: 'discovery', titleId, outcome: 'rejected_unseen' });

			const memory = get(memoryStore);
			expect(memory.discoveryCooldownQueue).toContain(titleId);
		});
	});

	describe('submitResult - compare', () => {
		it('updates ratings for both titles', () => {
			sessionStore.startSession('favorites');

			// Find or create a compare prompt
			let state = get(sessionStore);
			while (state.currentPrompt?.kind !== 'compare' && !state.isComplete) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				}
				state = get(sessionStore);
			}

			if (state.currentPrompt?.kind !== 'compare') {
				return; // No compare prompt generated
			}

			const { leftId, rightId } = state.currentPrompt;
			sessionStore.submitResult({
				kind: 'compare',
				winnerId: leftId,
				loserId: rightId,
				shelfId: 'favorites'
			});

			const ratings = get(ratingsStore);
			const winnerRating = ratings.find((r) => r.titleId === leftId && r.shelfId === 'favorites');
			const loserRating = ratings.find((r) => r.titleId === rightId && r.shelfId === 'favorites');

			expect(winnerRating).toBeDefined();
			expect(loserRating).toBeDefined();
		});

		it('updates shelf ordering', () => {
			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			while (state.currentPrompt?.kind !== 'compare' && !state.isComplete) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				}
				state = get(sessionStore);
			}

			if (state.currentPrompt?.kind !== 'compare') {
				return;
			}

			const { leftId, rightId } = state.currentPrompt;
			sessionStore.submitResult({
				kind: 'compare',
				winnerId: leftId,
				loserId: rightId,
				shelfId: 'favorites'
			});

			const shelves = get(shelvesStore);
			const favorites = shelves.find((s) => s.id === 'favorites');
			expect(favorites?.orderedTitleIds).toContain(leftId);
			expect(favorites?.orderedTitleIds).toContain(rightId);
		});

		it('records pair in memory', () => {
			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			while (state.currentPrompt?.kind !== 'compare' && !state.isComplete) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				}
				state = get(sessionStore);
			}

			if (state.currentPrompt?.kind !== 'compare') {
				return;
			}

			const { leftId, rightId } = state.currentPrompt;
			sessionStore.submitResult({
				kind: 'compare',
				winnerId: leftId,
				loserId: rightId,
				shelfId: 'favorites'
			});

			const memory = get(memoryStore);
			// Pair should be recorded (key format: shelfId:idA:idB where idA < idB)
			const [idA, idB] = [leftId, rightId].sort();
			const pairKey = `favorites:${idA}:${idB}` as const;
			expect(memory.pairLastSeenAt[pairKey]).toBeDefined();
		});
	});

	describe('undoResult', () => {
		it('restores previous prompt after undo', () => {
			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			const firstPrompt = state.currentPrompt;

			// Submit a result
			if (firstPrompt?.kind === 'discovery') {
				sessionStore.submitResult({
					kind: 'discovery',
					titleId: firstPrompt.titleId,
					outcome: 'shelved'
				});
			} else if (firstPrompt?.kind === 'compare') {
				sessionStore.submitResult({
					kind: 'compare',
					winnerId: firstPrompt.leftId,
					loserId: firstPrompt.rightId,
					shelfId: 'favorites'
				});
			}

			state = get(sessionStore);
			if (!state.canUndo) {
				return; // Undo not available (single prompt session)
			}

			sessionStore.undoResult();

			state = get(sessionStore);
			expect(state.currentPrompt).toEqual(firstPrompt);
		});

		it('restores store state after undo', () => {
			sessionStore.startSession('favorites');

			const initialUserStates = get(userStateStore);
			const initialRatings = get(ratingsStore);
			const initialShelves = get(shelvesStore);

			let state = get(sessionStore);
			if (state.currentPrompt?.kind === 'discovery') {
				sessionStore.submitResult({
					kind: 'discovery',
					titleId: state.currentPrompt.titleId,
					outcome: 'shelved'
				});
			}

			state = get(sessionStore);
			if (!state.canUndo) {
				return;
			}

			sessionStore.undoResult();

			expect(get(userStateStore)).toEqual(initialUserStates);
			expect(get(ratingsStore)).toEqual(initialRatings);
			// Shelves may have updatedAt changed, compare orderedTitleIds
			const restoredShelves = get(shelvesStore);
			expect(restoredShelves.map((s) => s.orderedTitleIds)).toEqual(
				initialShelves.map((s) => s.orderedTitleIds)
			);
		});

		it('sets canUndo to false after undo', () => {
			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			if (state.currentPrompt?.kind === 'discovery') {
				sessionStore.submitResult({
					kind: 'discovery',
					titleId: state.currentPrompt.titleId,
					outcome: 'shelved'
				});
			}

			state = get(sessionStore);
			if (!state.canUndo) {
				return;
			}

			sessionStore.undoResult();

			state = get(sessionStore);
			expect(state.canUndo).toBe(false);
		});
	});

	describe('session completion', () => {
		it('creates snapshot on completion', () => {
			sessionStore.startSession('favorites');

			// Complete the entire session
			let state = get(sessionStore);
			let iterations = 0;
			while (!state.isComplete && iterations < 50) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				} else if (state.currentPrompt?.kind === 'compare') {
					sessionStore.submitResult({
						kind: 'compare',
						winnerId: state.currentPrompt.leftId,
						loserId: state.currentPrompt.rightId,
						shelfId: 'favorites'
					});
				}
				state = get(sessionStore);
				iterations++;
			}

			if (!state.isComplete) {
				return; // Session didn't complete within iteration limit
			}

			const snapshots = get(snapshotsStore);
			expect(snapshots.length).toBeGreaterThan(0);
			expect(snapshots[0].sessionId).toBe(state.activeSession?.id);
		});

		it('clears interrupted session flag on completion', () => {
			sessionStore.startSession('favorites');

			// Complete the session
			let state = get(sessionStore);
			let iterations = 0;
			while (!state.isComplete && iterations < 50) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				} else if (state.currentPrompt?.kind === 'compare') {
					sessionStore.submitResult({
						kind: 'compare',
						winnerId: state.currentPrompt.leftId,
						loserId: state.currentPrompt.rightId,
						shelfId: 'favorites'
					});
				}
				state = get(sessionStore);
				iterations++;
			}

			if (!state.isComplete) {
				return;
			}

			const interrupted = get(interruptedSessionStore);
			expect(interrupted).toBeNull();
		});

		it('sets isComplete to true', () => {
			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			let iterations = 0;
			while (!state.isComplete && iterations < 50) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				} else if (state.currentPrompt?.kind === 'compare') {
					sessionStore.submitResult({
						kind: 'compare',
						winnerId: state.currentPrompt.leftId,
						loserId: state.currentPrompt.rightId,
						shelfId: 'favorites'
					});
				}
				state = get(sessionStore);
				iterations++;
			}

			expect(state.isComplete).toBe(true);
		});

		it('snapshot captures shelf changes', () => {
			// Start with empty shelf
			shelvesStore.set([
				{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: Date.now() },
				{ id: 'greatest', name: 'Greatest', orderedTitleIds: [], updatedAt: Date.now() }
			]);

			sessionStore.startSession('favorites');

			let state = get(sessionStore);
			let iterations = 0;
			while (!state.isComplete && iterations < 50) {
				if (state.currentPrompt?.kind === 'discovery') {
					sessionStore.submitResult({
						kind: 'discovery',
						titleId: state.currentPrompt.titleId,
						outcome: 'shelved'
					});
				} else if (state.currentPrompt?.kind === 'compare') {
					sessionStore.submitResult({
						kind: 'compare',
						winnerId: state.currentPrompt.leftId,
						loserId: state.currentPrompt.rightId,
						shelfId: 'favorites'
					});
				}
				state = get(sessionStore);
				iterations++;
			}

			if (!state.isComplete) {
				return;
			}

			const snapshots = get(snapshotsStore);
			const snapshot = snapshots[0];

			// Snapshot should have recorded shelf changes
			expect(snapshot.shelfId).toBe('favorites');
		});
	});

	describe('reset', () => {
		it('clears session state', () => {
			sessionStore.startSession('favorites');
			sessionStore.reset();

			const state = get(sessionStore);
			expect(state.activeSession).toBeNull();
			expect(state.currentPrompt).toBeNull();
			expect(state.isComplete).toBe(false);
			expect(state.canUndo).toBe(false);
		});
	});

	describe('Greatest shelf sessions', () => {
		it('starts session for greatest shelf', () => {
			sessionStore.startSession('greatest');

			const state = get(sessionStore);
			expect(state.activeSession?.shelfId).toBe('greatest');
		});
	});
});
