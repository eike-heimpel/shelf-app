/**
 * Tests for Greatest pairing prior (Spec §6)
 *
 * Tests the Favorites neighborhood sampling logic used when selecting
 * opponents for Greatest shelf A/B comparisons.
 */

import { describe, it, expect } from 'vitest';

// Extract the filtering logic for testing (we'll need to export it or test via selectOpponent)
// For now, test the behavior through the public interface

import { selectOpponent, type OpponentSelectOptions } from './opponent-selector';
import type { EngineMemory, ShelfTitleStats, Shelf, UserProfile } from '$lib/types';
import type { EngineState } from '../types';
import type { CatalogTitle } from '$lib/catalog/types';
import { DEFAULT_ENGINE_CONFIG } from '../config';
import { SeededRNG } from '../rng';

describe('Greatest Pairing Prior', () => {
	const emptyMemory: EngineMemory = {
		pairLastSeenAt: {},
		recentTitlesQueue: {},
		discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
	};

	const emptyProfile: UserProfile = {
		seenCounts: {},
		unseenCounts: {},
		shelfAddCounts: {},
		shelfRejectCounts: {}
	};

	// Build a mock state with Favorites shelf ordered by rank
	function createMockState(seenCount: number): EngineState {
		const seenIds = Array.from({ length: seenCount }, (_, i) => `title-${i}`);
		const catalog = new Map<string, CatalogTitle>();
		for (const id of seenIds) {
			catalog.set(id, {
				id,
				name: id,
				year: 2020,
				genres: [],
				countries: [],
				decade: '2020s',
				moods: [],
				popularity: 0.5
			});
		}
		return {
			userStates: seenIds.map(id => ({ titleId: id, state: 'shelved' as const })),
			shelves: [],
			catalogTitleIds: seenIds,
			ratings: [],
			memory: emptyMemory,
			catalog,
			profile: emptyProfile
		};
	}

	// Build a sparse state with specific seen titles
	function createSparseState(seenIds: string[]): EngineState {
		const catalog = new Map<string, CatalogTitle>();
		for (const id of seenIds) {
			catalog.set(id, {
				id,
				name: id,
				year: 2020,
				genres: [],
				countries: [],
				decade: '2020s',
				moods: [],
				popularity: 0.5
			});
		}
		return {
			userStates: seenIds.map(id => ({ titleId: id, state: 'shelved' as const })),
			shelves: [],
			catalogTitleIds: seenIds,
			ratings: [],
			memory: emptyMemory,
			catalog,
			profile: emptyProfile
		};
	}

	function createFavoritesOrder(count: number): string[] {
		// titles ordered by rank: title-0 is rank 0 (best), title-99 is rank 99
		return Array.from({ length: count }, (_, i) => `title-${i}`);
	}

	const emptyStats: ShelfTitleStats[] = [];

	const greatestShelf: Shelf = {
		id: 'greatest',
		name: 'Greatest',
		orderedTitleIds: [],
		updatedAt: 0
	};

	describe('window constraint', () => {
		it('should prefer opponents within window for early sessions (W=25)', () => {
			const state = createMockState(100);
			const favoritesOrder = createFavoritesOrder(100);
			const rng = new SeededRNG(12345);

			// Focus on title-50 (middle of shelf)
			// With W=25, valid opponents are title-25 to title-75
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 0, // early session
				greatestPromptIndex: 1
			};

			const results: string[] = [];
			for (let i = 0; i < 20; i++) {
				const opponent = selectOpponent(
					'title-50',
					state,
					emptyMemory,
					'greatest',
					greatestShelf,
					emptyStats,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					Date.now(),
					new SeededRNG(i * 1000),
					options
				);
				if (opponent) results.push(opponent);
			}

			// All opponents should be within window of focus (±25)
			for (const opponent of results) {
				const opponentRank = parseInt(opponent.split('-')[1]);
				expect(opponentRank).toBeGreaterThanOrEqual(25);
				expect(opponentRank).toBeLessThanOrEqual(75);
			}
		});

		it('should use larger window (W=50) for later sessions', () => {
			const state = createMockState(200);
			const favoritesOrder = createFavoritesOrder(200);

			// Focus on title-100 (middle)
			// With W=50, valid opponents are title-50 to title-150
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 5, // later session (>2)
				greatestPromptIndex: 1
			};

			const results: string[] = [];
			for (let i = 0; i < 20; i++) {
				const opponent = selectOpponent(
					'title-100',
					state,
					emptyMemory,
					'greatest',
					greatestShelf,
					emptyStats,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					Date.now(),
					new SeededRNG(i * 1000),
					options
				);
				if (opponent) results.push(opponent);
			}

			// Should find opponents - window is larger
			expect(results.length).toBeGreaterThan(0);

			// Verify window bounds
			for (const opponent of results) {
				const opponentRank = parseInt(opponent.split('-')[1]);
				expect(opponentRank).toBeGreaterThanOrEqual(50);
				expect(opponentRank).toBeLessThanOrEqual(150);
			}
		});
	});

	describe('no extreme early rule', () => {
		it('should block top-10 vs bottom-quartile pairs in early sessions', () => {
			const state = createMockState(200);
			const favoritesOrder = createFavoritesOrder(200);

			// Focus on title-5 (top 10)
			// Bottom quartile starts at rank 150
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 0, // early session
				greatestPromptIndex: 1
			};

			const results: string[] = [];
			for (let i = 0; i < 50; i++) {
				const opponent = selectOpponent(
					'title-5', // top 10
					state,
					emptyMemory,
					'greatest',
					greatestShelf,
					emptyStats,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					Date.now(),
					new SeededRNG(i * 1000),
					options
				);
				if (opponent) results.push(opponent);
			}

			// No opponent should be from bottom quartile (rank >= 150)
			for (const opponent of results) {
				const opponentRank = parseInt(opponent.split('-')[1]);
				expect(opponentRank).toBeLessThan(150);
			}
		});

		it('should allow top-10 vs bottom-quartile in later sessions', () => {
			const state = createMockState(200);
			const favoritesOrder = createFavoritesOrder(200);

			// Focus on title-5 (top 10), but with expanded window and later session
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 5, // later session
				greatestPromptIndex: 5 // exploration prompt (every 5th)
			};

			// With exploration and later session, the extreme rule shouldn't apply
			// and window expands to 100, so we might get opponents further away
			const opponent = selectOpponent(
				'title-5',
				state,
				emptyMemory,
				'greatest',
				greatestShelf,
				emptyStats,
				DEFAULT_ENGINE_CONFIG.ab.opponent,
				DEFAULT_ENGINE_CONFIG.glicko,
				Date.now(),
				new SeededRNG(99999),
				options
			);

			// Should find an opponent (even if far away due to fallback)
			expect(opponent).not.toBeNull();
		});
	});

	describe('fallback behavior', () => {
		it('should fall back to any pair when window is exhausted', () => {
			// Create a sparse scenario: only 2 seen titles at opposite ends
			const state = createSparseState(['title-0', 'title-199']);
			const favoritesOrder = createFavoritesOrder(200);

			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 5, // later session (no extreme rule)
				greatestPromptIndex: 1
			};

			// These titles are 199 ranks apart, way outside any window
			// Should still find opponent via fallback
			const opponent = selectOpponent(
				'title-0',
				state,
				emptyMemory,
				'greatest',
				greatestShelf,
				emptyStats,
				DEFAULT_ENGINE_CONFIG.ab.opponent,
				DEFAULT_ENGINE_CONFIG.glicko,
				Date.now(),
				new SeededRNG(12345),
				options
			);

			expect(opponent).toBe('title-199'); // Only other option
		});
	});

	describe('boot band constraint', () => {
		it('should constrain opponents to within band when greatestBootBandMax is set', () => {
			const state = createMockState(100);
			const favoritesOrder = createFavoritesOrder(100);

			// Focus on title-10 (within band)
			// Band max = 25, so opponents should be ranks 0-24 only
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 0,
				greatestPromptIndex: 1,
				greatestBootBandMax: 25 // Constrain to top 25
			};

			const results: string[] = [];
			for (let i = 0; i < 30; i++) {
				const opponent = selectOpponent(
					'title-10',
					state,
					emptyMemory,
					'greatest',
					greatestShelf,
					emptyStats,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					Date.now(),
					new SeededRNG(i * 1000),
					options
				);
				if (opponent) results.push(opponent);
			}

			expect(results.length).toBeGreaterThan(0);

			// All opponents should be within band (ranks 0-24)
			for (const opponent of results) {
				const opponentRank = parseInt(opponent.split('-')[1]);
				expect(opponentRank).toBeLessThan(25);
			}
		});

		it('should exclude titles outside band even if they would otherwise be valid', () => {
			const state = createMockState(100);
			const favoritesOrder = createFavoritesOrder(100);

			// Focus on title-20, very close to title-26 (which is outside band)
			// Without band constraint, title-26 would be a valid opponent
			// With band constraint of 25, it should be excluded
			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 0,
				greatestPromptIndex: 1,
				greatestBootBandMax: 25
			};

			const results: string[] = [];
			for (let i = 0; i < 50; i++) {
				const opponent = selectOpponent(
					'title-20',
					state,
					emptyMemory,
					'greatest',
					greatestShelf,
					emptyStats,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					Date.now(),
					new SeededRNG(i * 1000),
					options
				);
				if (opponent) results.push(opponent);
			}

			// Should never select title-26 or beyond
			for (const opponent of results) {
				const opponentRank = parseInt(opponent.split('-')[1]);
				expect(opponentRank).toBeLessThan(25);
			}
		});
	});

	describe('titles not in Favorites', () => {
		it('should allow pairing with titles not in Favorites order', () => {
			const state = createSparseState(['title-0', 'new-title']); // new-title not in favorites
			const favoritesOrder = createFavoritesOrder(100); // doesn't include 'new-title'

			const options: OpponentSelectOptions = {
				favoritesOrder,
				greatestSessionCount: 0,
				greatestPromptIndex: 1
			};

			const opponent = selectOpponent(
				'title-0',
				state,
				emptyMemory,
				'greatest',
				greatestShelf,
				emptyStats,
				DEFAULT_ENGINE_CONFIG.ab.opponent,
				DEFAULT_ENGINE_CONFIG.glicko,
				Date.now(),
				new SeededRNG(12345),
				options
			);

			// Should find the new title as opponent (it passes filter since not in favorites)
			expect(opponent).toBe('new-title');
		});
	});
});
