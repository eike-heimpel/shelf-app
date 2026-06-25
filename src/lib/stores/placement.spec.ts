/**
 * Placement Store Tests
 *
 * Tests the placement mini-run flow: a lightweight sequence of 3-5 comparisons
 * to place or refine a single title's position on a shelf.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { placementStore } from './placement';
import { titlesStore } from './titles';
import { userStateStore, shelvesStore } from './user';
import { ratingsStore } from './ratings';
import { memoryStore } from './memory';
import type { Shelf, UserTitleState } from '$lib/types';

function createInitialShelves(): Shelf[] {
	return [
		{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: Date.now() },
		{ id: 'greatest', name: 'Greatest', orderedTitleIds: [], updatedAt: Date.now() }
	];
}

describe('Placement Store', () => {
	// Get title IDs from the bundled catalog
	let catalogTitleIds: string[];

	beforeEach(() => {
		// Get actual catalog titles
		const titles = get(titlesStore);
		catalogTitleIds = titles.slice(0, 20).map((t) => t.id);

		// Create seen states from real catalog titles (need at least 2 for placement)
		const seenStates: UserTitleState[] = catalogTitleIds.slice(0, 6).map((id) => ({
			titleId: id,
			state: 'shelved' as const
		}));

		placementStore.reset();
		userStateStore.set(seenStates);
		shelvesStore.set(createInitialShelves());
		ratingsStore.set([]);
		memoryStore.set({ pairLastSeenAt: {}, recentTitlesQueue: {}, discoveryCooldownQueue: [], smoothedBadRate: 0.5 });
	});

	describe('start', () => {
		it('returns true when placement can start', () => {
			const result = placementStore.start(catalogTitleIds[0], 'favorites');
			expect(result).toBe(true);
		});

		it('sets active state', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'favorites');

			const state = get(placementStore);
			expect(state.active).toBe(true);
			expect(state.focusTitleId).toBe(focusId);
			expect(state.shelfId).toBe('favorites');
		});

		it('generates initial prompt', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const state = get(placementStore);
			expect(state.currentPrompt).not.toBeNull();
			expect(state.currentPrompt?.kind).toBe('compare');
		});

		it('prompt includes focus title', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'favorites');

			const state = get(placementStore);
			const prompt = state.currentPrompt;
			expect(prompt?.leftId === focusId || prompt?.rightId === focusId).toBe(true);
		});

		it('sets initial progress', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const state = get(placementStore);
			expect(state.progress.current).toBe(0);
			expect(state.progress.total).toBeGreaterThanOrEqual(3);
		});

		it('returns false when not enough seen titles', () => {
			userStateStore.set([{ titleId: catalogTitleIds[0], state: 'shelved' }]);

			const result = placementStore.start(catalogTitleIds[0], 'favorites');
			expect(result).toBe(false);

			const state = get(placementStore);
			expect(state.active).toBe(false);
		});

		it('returns false when focus title not seen', () => {
			// Set only titles 1-3 as seen, not title 0
			userStateStore.set(
				catalogTitleIds.slice(1, 4).map((id) => ({ titleId: id, state: 'shelved' as const }))
			);

			const result = placementStore.start(catalogTitleIds[0], 'favorites');
			expect(result).toBe(false);
		});
	});

	describe('submitResult', () => {
		it('updates ratings for both titles', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const state = get(placementStore);
			const prompt = state.currentPrompt!;
			const winnerId = prompt.leftId;
			const loserId = prompt.rightId;

			placementStore.submitResult(winnerId);

			const ratings = get(ratingsStore);
			const winnerRating = ratings.find(
				(r) => r.titleId === winnerId && r.shelfId === 'favorites'
			);
			const loserRating = ratings.find((r) => r.titleId === loserId && r.shelfId === 'favorites');

			expect(winnerRating).toBeDefined();
			expect(loserRating).toBeDefined();
		});

		it('updates shelf ordering', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const state = get(placementStore);
			const prompt = state.currentPrompt!;

			placementStore.submitResult(prompt.leftId);

			const shelves = get(shelvesStore);
			const favorites = shelves.find((s) => s.id === 'favorites');
			expect(favorites?.orderedTitleIds).toContain(prompt.leftId);
			expect(favorites?.orderedTitleIds).toContain(prompt.rightId);
		});

		it('increments progress', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const initialState = get(placementStore);
			const prompt = initialState.currentPrompt!;

			placementStore.submitResult(prompt.leftId);

			const state = get(placementStore);
			expect(state.progress.current).toBe(1);
		});

		it('generates new prompt after submit', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const initialState = get(placementStore);
			const firstPrompt = initialState.currentPrompt;

			placementStore.submitResult(firstPrompt!.leftId);

			const state = get(placementStore);
			// Either new prompt or complete
			if (!state.isComplete) {
				expect(state.currentPrompt).not.toBeNull();
			}
		});

		it('focus title always in prompt', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'favorites');

			let state = get(placementStore);
			while (!state.isComplete && state.currentPrompt) {
				const prompt = state.currentPrompt;
				expect(prompt.leftId === focusId || prompt.rightId === focusId).toBe(true);
				placementStore.submitResult(prompt.leftId);
				state = get(placementStore);
			}
		});

		it('records pair in memory', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			const state = get(placementStore);
			const prompt = state.currentPrompt!;
			const [idA, idB] = [prompt.leftId, prompt.rightId].sort();

			placementStore.submitResult(prompt.leftId);

			const memory = get(memoryStore);
			const pairKey = `favorites:${idA}:${idB}` as const;
			expect(memory.pairLastSeenAt[pairKey]).toBeDefined();
		});
	});

	describe('completion', () => {
		it('completes after target count', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			let state = get(placementStore);
			const targetCount = state.progress.total;
			let iterations = 0;

			while (!state.isComplete && iterations < targetCount + 5) {
				if (state.currentPrompt) {
					placementStore.submitResult(state.currentPrompt.leftId);
				}
				state = get(placementStore);
				iterations++;
			}

			expect(state.isComplete).toBe(true);
			expect(state.progress.current).toBe(state.progress.total);
		});

		it('clears currentPrompt on completion', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			let state = get(placementStore);
			while (!state.isComplete && state.currentPrompt) {
				placementStore.submitResult(state.currentPrompt.leftId);
				state = get(placementStore);
			}

			expect(state.currentPrompt).toBeNull();
		});

		it('title ends up in shelf order', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'favorites');

			let state = get(placementStore);
			while (!state.isComplete && state.currentPrompt) {
				placementStore.submitResult(state.currentPrompt.leftId);
				state = get(placementStore);
			}

			const shelves = get(shelvesStore);
			const favorites = shelves.find((s) => s.id === 'favorites');
			expect(favorites?.orderedTitleIds).toContain(focusId);
		});
	});

	describe('cancel', () => {
		it('resets state on cancel', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');
			placementStore.cancel();

			const state = get(placementStore);
			expect(state.active).toBe(false);
			expect(state.focusTitleId).toBeNull();
			expect(state.currentPrompt).toBeNull();
		});

		it('can start new placement after cancel', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');
			placementStore.cancel();

			const result = placementStore.start(catalogTitleIds[1], 'favorites');
			expect(result).toBe(true);

			const state = get(placementStore);
			expect(state.focusTitleId).toBe(catalogTitleIds[1]);
		});
	});

	describe('reset', () => {
		it('clears all state', () => {
			placementStore.start(catalogTitleIds[0], 'favorites');

			let state = get(placementStore);
			if (state.currentPrompt) {
				placementStore.submitResult(state.currentPrompt.leftId);
			}

			placementStore.reset();

			state = get(placementStore);
			expect(state.active).toBe(false);
			expect(state.focusTitleId).toBeNull();
			expect(state.shelfId).toBeNull();
			expect(state.currentPrompt).toBeNull();
			expect(state.isComplete).toBe(false);
		});
	});

	describe('greatest shelf', () => {
		it('can place title on greatest shelf', () => {
			const result = placementStore.start(catalogTitleIds[0], 'greatest');
			expect(result).toBe(true);

			const state = get(placementStore);
			expect(state.shelfId).toBe('greatest');
		});

		it('updates greatest shelf order', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'greatest');

			let state = get(placementStore);
			while (!state.isComplete && state.currentPrompt) {
				placementStore.submitResult(state.currentPrompt.leftId);
				state = get(placementStore);
			}

			const shelves = get(shelvesStore);
			const greatest = shelves.find((s) => s.id === 'greatest');
			expect(greatest?.orderedTitleIds).toContain(focusId);
		});
	});

	describe('opponent variety', () => {
		it('avoids repeating opponents when possible', () => {
			const focusId = catalogTitleIds[0];
			placementStore.start(focusId, 'favorites');

			const opponents: string[] = [];
			let state = get(placementStore);

			while (!state.isComplete && state.currentPrompt) {
				const prompt = state.currentPrompt;
				const opponent = prompt.leftId === focusId ? prompt.rightId : prompt.leftId;
				opponents.push(opponent);
				placementStore.submitResult(prompt.leftId);
				state = get(placementStore);
			}

			// With 5+ seen titles, should have variety in first 3 opponents
			const uniqueOpponents = new Set(opponents.slice(0, 3));
			expect(uniqueOpponents.size).toBeGreaterThanOrEqual(2);
		});
	});
});
