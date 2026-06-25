/**
 * Engine Checklist Tests
 *
 * Comprehensive tests for engine behaviors per Engine Spec v1.1
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { EngineState, ABPrompt, ABResult, DiscoveryPrompt, DiscoveryResult } from './types';
import type { CatalogTitle } from '$lib/catalog/types';
import type { EngineMemory, ShelfTitleStats } from '$lib/types';
import { selectDiscoveryTitle } from './selection/discovery-selector';
import { selectFocusTitle } from './selection/focus-selector';
import { selectOpponent } from './selection/opponent-selector';
import { DEFAULT_ENGINE_CONFIG } from './config';
import {
	recordDiscoveryCleared,
	recordPairSeen,
	recordTitleFatigue,
	isInDiscoveryCooldown,
	isInTitleFatigue,
	getPairLastSeen
} from '$lib/stores/memory';
import { updateRatings, createInitialStats, getOrCreateStats } from './glicko';
import * as ab from './blocks/ab';
import * as discovery from './blocks/discovery';
import { applyDeltaToState, applyResult, createContext, generatePrompt } from './runner';
import { composeSession } from './composer';
import { SystemRNG } from './rng';

const rng = new SystemRNG();

// Test catalog with varying popularity
function makeCatalog(count: number): Map<string, CatalogTitle> {
	const catalog = new Map<string, CatalogTitle>();
	for (let i = 0; i < count; i++) {
		// Popularity ranges from 0.1 to 1.0, higher index = higher popularity
		const popularity = 0.1 + (i / count) * 0.9;
		catalog.set(`title-${i}`, {
			id: `title-${i}`,
			name: `Title ${i}`,
			year: 2000 + i,
			genres: [],
			countries: [],
			decade: `${Math.floor((2000 + i) / 10) * 10}s`,
			moods: [],
			popularity
		});
	}
	return catalog;
}

function makeEmptyMemory(): EngineMemory {
	return {
		pairLastSeenAt: {},
		recentTitlesQueue: {},
		discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
	};
}

function makeState(opts: {
	shelvedCount?: number;
	unshelvedCount?: number;
	unratedCount?: number;
	catalogSize?: number;
}): EngineState {
	const { shelvedCount = 0, unshelvedCount = 0, unratedCount = 0, catalogSize = 30 } = opts;

	const userStates: { titleId: string; state: 'shelved' | 'rejected_seen' | 'rejected_unseen' | 'watchlist' }[] = [];

	for (let i = 0; i < shelvedCount; i++) {
		userStates.push({ titleId: `title-${i}`, state: 'shelved' });
	}
	for (let i = shelvedCount; i < shelvedCount + unshelvedCount; i++) {
		userStates.push({ titleId: `title-${i}`, state: 'rejected_unseen' });
	}

	const catalogTitleIds = Array.from({ length: catalogSize }, (_, i) => `title-${i}`);
	const catalog = makeCatalog(catalogSize);

	return {
		userStates,
		shelves: [{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: Date.now() }],
		catalogTitleIds,
		ratings: [],
		memory: makeEmptyMemory(),
		catalog,
		profile: { seenCounts: {}, unseenCounts: {}, shelfAddCounts: {}, shelfRejectCounts: {} }
	};
}

// ============================================================================
// A) DISCOVERY SELECTION BEHAVIOR
// ============================================================================
describe('A) Discovery selection behaves', () => {
	describe('No repeats', () => {
		it('running 50 discovery prompts never shows the same title twice', () => {
			let state = makeState({ catalogSize: 100 });
			const seen = new Set<string>();

			for (let i = 0; i < 50; i++) {
				const titleId = selectDiscoveryTitle(
					state,
					state.memory,
					state.catalog,
					DEFAULT_ENGINE_CONFIG.discovery,
					state.profile,
					rng
				);

				if (titleId === null) break; // exhausted

				expect(seen.has(titleId)).toBe(false);
				seen.add(titleId);

				// Properly update state: add to userStates (rated) and memory (cooldown)
				state = {
					...state,
					userStates: [...state.userStates, { titleId, state: 'shelved' }],
					memory: recordDiscoveryCleared(state.memory, titleId)
				};
			}

			expect(seen.size).toBe(50);
		});
	});

	describe('Likely-seen bias', () => {
		it('in a mixed catalog, discovery draws skew toward high popularity (top decile appears disproportionately)', () => {
			const catalogSize = 100;
			const state = makeState({ catalogSize });
			let memory = state.memory;

			const picks: string[] = [];
			const topDecileIds = new Set(
				Array.from({ length: 10 }, (_, i) => `title-${catalogSize - 1 - i}`)
			);

			// Run 100 selections (with fresh memory each time to see distribution)
			for (let i = 0; i < 100; i++) {
				const titleId = selectDiscoveryTitle(
					state,
					makeEmptyMemory(), // Fresh memory each time to see raw distribution
					state.catalog,
					DEFAULT_ENGINE_CONFIG.discovery,
					state.profile,
					rng
				);
				if (titleId) picks.push(titleId);
			}

			// Count how many picks were from top decile
			const topDecilePicks = picks.filter((id) => topDecileIds.has(id)).length;
			// With popularity-weighted selection, top 10% should appear more than 10% of time
			// Expect at least 30% from top decile (3x baseline)
			expect(topDecilePicks).toBeGreaterThanOrEqual(30);
		});
	});

	describe('Cooldown works', () => {
		it('titles in discovery cooldown queue are never re-selected', () => {
			const state = makeState({ catalogSize: 50 });
			const cooldownSize = DEFAULT_ENGINE_CONFIG.discovery.cooldownTitles; // 30

			// Fill cooldown with first 30 titles
			let memory = state.memory;
			for (let i = 0; i < cooldownSize; i++) {
				memory = recordDiscoveryCleared(memory, `title-${i}`);
			}

			// Now select should only pick from titles 30-49
			const stateWithMemory = { ...state, memory };
			for (let i = 0; i < 20; i++) {
				const titleId = selectDiscoveryTitle(
					stateWithMemory,
					memory,
					state.catalog,
					DEFAULT_ENGINE_CONFIG.discovery,
					state.profile,
					rng
				);
				if (titleId) {
					const idx = parseInt(titleId.split('-')[1]);
					expect(idx).toBeGreaterThanOrEqual(cooldownSize);
				}
			}
		});
	});
});

// ============================================================================
// B) A/B ELIGIBILITY IS STRICT
// ============================================================================
describe('B) A/B eligibility is strict', () => {
	describe('Seen-only guarantee', () => {
		it('every A/B prompt contains two titles with seenState=seen', () => {
			const state = makeState({ shelvedCount: 10, unshelvedCount: 5, catalogSize: 30 });

			for (let i = 0; i < 20; i++) {
				const prompt = ab.generate(state, undefined, rng);
				if (prompt) {
					// Both titles must be in seen list
					const seenIds = new Set(
						state.userStates.filter((s) => s.state === 'shelved').map((s) => s.titleId)
					);
					expect(seenIds.has(prompt.leftId)).toBe(true);
					expect(seenIds.has(prompt.rightId)).toBe(true);
				}
			}
		});

		it('A/B returns null when fewer than 2 seen titles', () => {
			const state1 = makeState({ shelvedCount: 0 });
			expect(ab.generate(state1, undefined, rng)).toBe(null);

			const state2 = makeState({ shelvedCount: 1 });
			expect(ab.generate(state2, undefined, rng)).toBe(null);
		});
	});

	describe('Activation works', () => {
		it('when a seen title enters A/B for the first time, it gets initialized with rating0/RD0', () => {
			const state = makeState({ shelvedCount: 5 });
			const config = DEFAULT_ENGINE_CONFIG.glicko;

			// Generate prompt
			const prompt = ab.generate(state, undefined, rng);
			expect(prompt).not.toBe(null);
			if (!prompt) return;

			// Get or create stats for the titles
			const { stats: leftStats, isNew: leftNew } = getOrCreateStats(
				state.ratings,
				'favorites',
				prompt.leftId,
				config
			);
			const { stats: rightStats, isNew: rightNew } = getOrCreateStats(
				state.ratings,
				'favorites',
				prompt.rightId,
				config
			);

			// Both should be new (not in state.ratings)
			expect(leftNew).toBe(true);
			expect(rightNew).toBe(true);

			// Both should have initial values
			expect(leftStats.rating).toBe(config.initialRating);
			expect(leftStats.rd).toBe(config.initialRD);
			expect(rightStats.rating).toBe(config.initialRating);
			expect(rightStats.rd).toBe(config.initialRD);
		});
	});
});

// ============================================================================
// C) PAIRING AVOIDS REPETITION AND FATIGUE
// ============================================================================
describe('C) Pairing avoids repetition and fatigue', () => {
	describe('Pair cooldown', () => {
		it('same (A,B) pair is not repeated within cooldown period', () => {
			const state = makeState({ shelvedCount: 10 });
			const shelfId = 'favorites';
			const now = Date.now();

			// Record a pair as recently seen
			const pairA = 'title-0';
			const pairB = 'title-1';
			let memory = recordPairSeen(state.memory, shelfId, pairA, pairB, now);

			// Verify cooldown is tracked
			const lastSeen = getPairLastSeen(memory, shelfId, pairA, pairB);
			expect(lastSeen).toBe(now);

			// Select opponent should avoid this pair
			const stateWithMemory: EngineState = { ...state, memory };
			let avoidedPair = true;
			for (let i = 0; i < 20; i++) {
				const opponent = selectOpponent(
					pairA,
					stateWithMemory,
					memory,
					shelfId,
					stateWithMemory.shelves[0],
					[],
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					now,
					rng
				);
				if (opponent === pairB) {
					avoidedPair = false;
					break;
				}
			}
			expect(avoidedPair).toBe(true);
		});
	});

	describe('Title fatigue', () => {
		it('a title in title fatigue queue does not appear as focus', () => {
			const state = makeState({ shelvedCount: 10 });
			const shelfId = 'favorites';

			// Add title-0 to fatigue queue
			let memory = recordTitleFatigue(state.memory, shelfId, 'title-0');

			// Verify fatigue is tracked
			expect(isInTitleFatigue(memory, shelfId, 'title-0')).toBe(true);

			// Select focus should not pick fatigued title
			const stateWithMemory: EngineState = { ...state, memory };
			let pickedFatigued = false;
			for (let i = 0; i < 50; i++) {
				const focus = selectFocusTitle(
					stateWithMemory,
					memory,
					shelfId,
					undefined,
					[],
					DEFAULT_ENGINE_CONFIG.ab.focus,
					DEFAULT_ENGINE_CONFIG.glicko,
					350, // high avgRD to disable top bias
					Date.now(),
					rng
				);
				if (focus === 'title-0') {
					pickedFatigued = true;
					break;
				}
			}
			expect(pickedFatigued).toBe(false);
		});

		it('title fatigue queue respects size limit', () => {
			const state = makeState({ shelvedCount: 10 });
			const shelfId = 'favorites';
			const fatigueSize = DEFAULT_ENGINE_CONFIG.ab.titleFatigueSize; // 4

			// Add more than fatigueSize titles
			let memory = state.memory;
			for (let i = 0; i < fatigueSize + 2; i++) {
				memory = recordTitleFatigue(memory, shelfId, `title-${i}`);
			}

			// First entries should have been evicted
			expect(isInTitleFatigue(memory, shelfId, 'title-0')).toBe(false);
			expect(isInTitleFatigue(memory, shelfId, 'title-1')).toBe(false);
			// Recent entries should still be there
			expect(isInTitleFatigue(memory, shelfId, `title-${fatigueSize + 1}`)).toBe(true);
		});
	});

	describe('No extreme nonsense', () => {
		it('opponent selection respects rating gap limit', () => {
			const state = makeState({ shelvedCount: 10 });
			const shelfId = 'favorites';
			const config = DEFAULT_ENGINE_CONFIG;

			// Create ratings with large gap
			// title-0: 2000 (high)
			// title-1 to title-8: 1500 (neutral, gap 500 from title-0)
			// title-9: 1000 (low, gap 1000 from title-0)
			const ratings: ShelfTitleStats[] = [
				{
					shelfId,
					titleId: 'title-0',
					rating: 2000,
					rd: config.glicko.rdMin,
					matchesPlayed: 20,
					lastComparedAt: null
				},
				{
					shelfId,
					titleId: 'title-9',
					rating: 1000,
					rd: config.glicko.rdMin,
					matchesPlayed: 20,
					lastComparedAt: null
				}
			];

			for (let i = 1; i < 9; i++) {
				ratings.push({
					shelfId,
					titleId: `title-${i}`,
					rating: config.glicko.initialRating, // 1500
					rd: config.glicko.initialRD,
					matchesPlayed: 0,
					lastComparedAt: null
				});
			}

			const stateWithRatings: EngineState = { ...state, ratings };

			// All candidates fail ratingGapMax (400), so fallback triggers.
			// Fallback should pick closest-rated (title-1 to title-8 at gap 500)
			// rather than title-9 (gap 1000).
			const opponents: string[] = [];
			for (let i = 0; i < 30; i++) {
				const opponent = selectOpponent(
					'title-0',
					stateWithRatings,
					state.memory,
					shelfId,
					state.shelves[0],
					ratings,
					config.ab.opponent,
					config.glicko,
					Date.now(),
					rng
				);
				if (opponent) opponents.push(opponent);
			}

			// title-9 should never be picked (it's furthest from title-0)
			const pickedExtreme = opponents.filter((o) => o === 'title-9').length;
			expect(pickedExtreme).toBe(0);

			// All picks should be from title-1 to title-8 (closest to title-0)
			const validPicks = opponents.filter((o) => o !== 'title-9').length;
			expect(validPicks).toBe(opponents.length);
		});
	});
});

// ============================================================================
// D) RATING + UNCERTAINTY UPDATES ARE SANE
// ============================================================================
describe('D) Rating + uncertainty updates are sane', () => {
	const config = DEFAULT_ENGINE_CONFIG.glicko;

	describe('Winner moves up', () => {
		it('after A beats B, A rating increases', () => {
			const winner = createInitialStats('favorites', 'winner', config);
			const loser = createInitialStats('favorites', 'loser', config);

			const result = updateRatings(winner, loser, config, Date.now());

			expect(result.winner.rating).toBeGreaterThan(winner.rating);
		});

		it('after A beats B, B rating decreases', () => {
			const winner = createInitialStats('favorites', 'winner', config);
			const loser = createInitialStats('favorites', 'loser', config);

			const result = updateRatings(winner, loser, config, Date.now());

			expect(result.loser.rating).toBeLessThan(loser.rating);
		});

		it('upset causes larger rating change', () => {
			// Underdog (lower rated) beats favorite (higher rated)
			const underdog: ShelfTitleStats = {
				...createInitialStats('favorites', 'underdog', config),
				rating: 1400
			};
			const favorite: ShelfTitleStats = {
				...createInitialStats('favorites', 'favorite', config),
				rating: 1600
			};

			const result = updateRatings(underdog, favorite, config, Date.now());

			const underdogGain = result.winner.rating - underdog.rating;
			const favoriteLoss = favorite.rating - result.loser.rating;

			// Larger surprise = larger K factor effect
			expect(underdogGain).toBeGreaterThan(16); // More than half of K_base
		});
	});

	describe('Uncertainty shrinks', () => {
		it('RD decreases after each matchup', () => {
			const winner = createInitialStats('favorites', 'winner', config);
			const loser = createInitialStats('favorites', 'loser', config);

			const result = updateRatings(winner, loser, config, Date.now());

			expect(result.winner.rd).toBeLessThan(winner.rd);
			expect(result.loser.rd).toBeLessThan(loser.rd);
		});

		it('RD never below RD_min', () => {
			const winner: ShelfTitleStats = {
				...createInitialStats('favorites', 'winner', config),
				rd: config.rdMin + 1
			};
			const loser: ShelfTitleStats = {
				...createInitialStats('favorites', 'loser', config),
				rd: config.rdMin + 1
			};

			const result = updateRatings(winner, loser, config, Date.now());

			expect(result.winner.rd).toBeGreaterThanOrEqual(config.rdMin);
			expect(result.loser.rd).toBeGreaterThanOrEqual(config.rdMin);
		});

		it('RD at minimum stays at minimum', () => {
			const winner: ShelfTitleStats = {
				...createInitialStats('favorites', 'winner', config),
				rd: config.rdMin
			};
			const loser: ShelfTitleStats = {
				...createInitialStats('favorites', 'loser', config),
				rd: config.rdMin
			};

			const result = updateRatings(winner, loser, config, Date.now());

			expect(result.winner.rd).toBe(config.rdMin);
			expect(result.loser.rd).toBe(config.rdMin);
		});
	});

	describe('Stability emerges', () => {
		it('after ~30-50 comparisons on a small set, rankings stabilize', () => {
			// Create 5 titles with "true" ordering: A > B > C > D > E
			const trueOrder = ['A', 'B', 'C', 'D', 'E'];
			let ratings: ShelfTitleStats[] = trueOrder.map((id) =>
				createInitialStats('favorites', id, config)
			);

			// Simulate matches where higher-ranked always wins (consistent preferences)
			const pairs: [string, string][] = [];
			for (let i = 0; i < trueOrder.length; i++) {
				for (let j = i + 1; j < trueOrder.length; j++) {
					pairs.push([trueOrder[i], trueOrder[j]]);
				}
			}

			// Run 50 matches
			for (let match = 0; match < 50; match++) {
				// Pick random pair
				const [winner, loser] = pairs[match % pairs.length];

				const winnerStats = ratings.find((r) => r.titleId === winner)!;
				const loserStats = ratings.find((r) => r.titleId === loser)!;

				const result = updateRatings(winnerStats, loserStats, config, Date.now());

				// Update in place
				ratings = ratings.map((r) => {
					if (r.titleId === winner) return result.winner;
					if (r.titleId === loser) return result.loser;
					return r;
				});
			}

			// Sort by rating descending
			const sorted = [...ratings].sort((a, b) => b.rating - a.rating);
			const derivedOrder = sorted.map((r) => r.titleId);

			// After 50 consistent matches, order should match true order
			expect(derivedOrder).toEqual(trueOrder);
		});

		it('shelf orderedTitleIds reflects rating order after ab.apply()', () => {
			// This tests that the shelf display order matches ratings (regression test for unshift bug)
			const trueOrder = ['A', 'B', 'C'];
			let state = makeState({ shelvedCount: 0 });

			// Add our titles as seen
			state = {
				...state,
				userStates: trueOrder.map((id) => ({ titleId: id, state: 'shelved' as const })),
				shelves: [{ id: 'favorites', name: 'Favorites', orderedTitleIds: [], updatedAt: 0 }],
				ratings: trueOrder.map((id) => createInitialStats('favorites', id, config))
			};

			// Simulate: A beats B, A beats C, B beats C (consistent with A > B > C)
			const matches: [string, string][] = [
				['A', 'B'],
				['A', 'C'],
				['B', 'C']
			];

			for (const [winner, loser] of matches) {
				const prompt: ABPrompt = { kind: 'compare', leftId: winner, rightId: loser, shelfId: 'favorites' };
				const result: ABResult = { kind: 'compare', winnerId: winner, loserId: loser, shelfId: 'favorites' };
				const delta = ab.apply(state, prompt, result);

				// Apply delta to state
				state = applyDeltaToState(state, delta);
			}

			// The shelf's orderedTitleIds should match the true order
			const shelf = state.shelves.find((s) => s.id === 'favorites')!;
			expect(shelf.orderedTitleIds).toEqual(trueOrder);
		});

		it('loser does not rise to top after losing (regression)', () => {
			// Direct regression test: if C always loses, it should be last, not second
			let state = makeState({ shelvedCount: 0 });
			const titles = ['A', 'B', 'C'];

			state = {
				...state,
				userStates: titles.map((id) => ({ titleId: id, state: 'shelved' as const })),
				shelves: [{ id: 'favorites', name: 'Favorites', orderedTitleIds: [...titles], updatedAt: 0 }],
				ratings: titles.map((id) => createInitialStats('favorites', id, config))
			};

			// C loses to A multiple times
			for (let i = 0; i < 5; i++) {
				const prompt: ABPrompt = { kind: 'compare', leftId: 'A', rightId: 'C', shelfId: 'favorites' };
				const result: ABResult = { kind: 'compare', winnerId: 'A', loserId: 'C', shelfId: 'favorites' };
				const delta = ab.apply(state, prompt, result);
				state = applyDeltaToState(state, delta);
			}

			const shelf = state.shelves.find((s) => s.id === 'favorites')!;
			const cIndex = shelf.orderedTitleIds.indexOf('C');
			const aIndex = shelf.orderedTitleIds.indexOf('A');

			// C should be below A (higher index = lower rank)
			expect(cIndex).toBeGreaterThan(aIndex);
			// C should be last since it only lost
			expect(cIndex).toBe(shelf.orderedTitleIds.length - 1);
		});
	});
});

// ============================================================================
// E) EXHAUSTION + FALLBACK WORKS
// ============================================================================
describe('E) Exhaustion + fallback works', () => {
	describe('A/B exhaustion', () => {
		it('returns null when all seen titles in fatigue', () => {
			const state = makeState({ shelvedCount: 3 });
			const shelfId = 'favorites';
			const fatigueSize = DEFAULT_ENGINE_CONFIG.ab.titleFatigueSize;

			// Put all seen titles in fatigue
			let memory = state.memory;
			for (let i = 0; i < 3; i++) {
				memory = recordTitleFatigue(memory, shelfId, `title-${i}`);
			}

			// Focus selection should return null (or fallback to any)
			const focus = selectFocusTitle(
				state,
				memory,
				shelfId,
				undefined,
				[],
				DEFAULT_ENGINE_CONFIG.ab.focus,
				DEFAULT_ENGINE_CONFIG.glicko,
				350, // high avgRD to disable top bias
				Date.now(),
				rng
			);

			// With all 3 in fatigue, none eligible
			expect(focus).toBe(null);
		});
	});

	describe('Discovery exhaustion', () => {
		it('returns null when all catalog titles rated', () => {
			// All titles have been discovered
			const state = makeState({ shelvedCount: 15, unshelvedCount: 15, catalogSize: 30 });

			const prompt = discovery.generate(state, undefined, rng);

			// All titles rated, none left for discovery
			expect(prompt).toBe(null);
		});

		it('relaxes cooldown when remaining unrated are all in cooldown (small pool fallback)', () => {
			const state = makeState({ shelvedCount: 5, catalogSize: 10 });

			// Put remaining 5 unrated in cooldown
			let memory = state.memory;
			for (let i = 5; i < 10; i++) {
				memory = recordDiscoveryCleared(memory, `title-${i}`);
			}

			const stateWithMemory = { ...state, memory };
			const titleId = selectDiscoveryTitle(
				stateWithMemory,
				memory,
				state.catalog,
				DEFAULT_ENGINE_CONFIG.discovery,
				state.profile,
				rng
			);

			// With the new fallback, cooldown is relaxed when pool < 5
			// Should return a title from the cooldown queue
			expect(titleId).not.toBe(null);
		});
	});
});

// ============================================================================
// E-extra) SESSION BEHAVIOR WHEN BLOCKS EXHAUST
// ============================================================================
describe('E-extra) Session behavior when blocks exhaust', () => {
	it('A/B falls back to random when focus selection exhausted (fatigue)', () => {
		// With only 2 seen titles and all in fatigue, focus selection fails
		// but A/B falls back to random pairing
		const state = makeState({ shelvedCount: 2 });
		const shelfId = 'favorites';

		// Put both seen titles in fatigue
		let memory = state.memory;
		memory = recordTitleFatigue(memory, shelfId, 'title-0');
		memory = recordTitleFatigue(memory, shelfId, 'title-1');

		const stateWithFatigue: EngineState = { ...state, memory };

		// A/B block falls back to random - still returns a prompt
		const prompt = ab.generate(stateWithFatigue, undefined, rng);
		expect(prompt).not.toBe(null);
		expect(prompt?.kind).toBe('compare');
	});

	it('A/B returns null only when fewer than 2 seen titles', () => {
		const state0 = makeState({ shelvedCount: 0 });
		expect(ab.generate(state0, undefined, rng)).toBe(null);

		const state1 = makeState({ shelvedCount: 1 });
		expect(ab.generate(state1, undefined, rng)).toBe(null);
	});

	it('discovery block returns null when all titles rated', () => {
		const state = makeState({ shelvedCount: 10, unshelvedCount: 5, catalogSize: 15 });

		// All 15 titles are rated (10 seen + 5 unseen), none unrated
		const prompt = discovery.generate(state, undefined, rng);
		expect(prompt).toBe(null);
	});
});

// ============================================================================
// F) HISTORY IS COMPLETE
// ============================================================================
describe('F) History is complete', () => {
	describe('Delta generation', () => {
		it('discovery decision produces delta with user state change', () => {
			const state = makeState({ catalogSize: 30 });
			const prompt = discovery.generate(state, undefined, rng);
			expect(prompt).not.toBe(null);
			if (!prompt) return;

			const result: DiscoveryResult = {
				kind: 'discovery',
				titleId: prompt.titleId,
				outcome: 'shelved'
			};

			const delta = discovery.apply(state, prompt, result);

			expect(delta.userStateChanges.length).toBe(1);
			expect(delta.userStateChanges[0].titleId).toBe(prompt.titleId);
			expect(delta.userStateChanges[0].state).toBe('shelved');
			expect(delta.memoryChanges?.discoveryCleared).toBe(prompt.titleId);
		});

		it('A/B outcome produces delta with rating and memory changes', () => {
			const state = makeState({ shelvedCount: 5 });
			const prompt = ab.generate(state, undefined, rng);
			expect(prompt).not.toBe(null);
			if (!prompt) return;

			const result: ABResult = {
				kind: 'compare',
				winnerId: prompt.leftId,
				loserId: prompt.rightId,
				shelfId: 'favorites'
			};

			const delta = ab.apply(state, prompt, result);

			// Should have rating changes for both
			expect(delta.ratingChanges?.length).toBe(2);

			// Should have memory changes
			expect(delta.memoryChanges?.pairSeen).toBeDefined();
			expect(delta.memoryChanges?.titleFatigue?.length).toBe(2);

			// Should have shelf changes
			expect(delta.shelfChanges.length).toBe(1);
		});
	});

	describe('State reconstruction', () => {
		it('applying deltas reconstructs expected state', () => {
			let state = makeState({ catalogSize: 30 });

			// Simulate a short session
			const discoveryResults: DiscoveryResult[] = [];

			// Do 5 discovery clears
			for (let i = 0; i < 5; i++) {
				const prompt = discovery.generate(state, undefined, rng);
				if (!prompt) break;

				const result: DiscoveryResult = {
					kind: 'discovery',
					titleId: prompt.titleId,
					outcome: 'shelved'
				};
				discoveryResults.push(result);

				const delta = discovery.apply(state, prompt, result);
				state = applyDeltaToState(state, delta);
			}

			// Verify state has 5 seen titles
			const shelvedCount = state.userStates.filter((s) => s.state === 'shelved').length;
			expect(shelvedCount).toBe(5);

			// Do some A/B comparisons
			for (let i = 0; i < 3; i++) {
				const prompt = ab.generate(state, undefined, rng);
				if (!prompt) break;

				const result: ABResult = {
					kind: 'compare',
					winnerId: prompt.leftId,
					loserId: prompt.rightId,
					shelfId: 'favorites'
				};

				const delta = ab.apply(state, prompt, result);
				state = applyDeltaToState(state, delta);
			}

			// Verify ratings exist
			expect(state.ratings.length).toBeGreaterThan(0);

			// Verify memory updated
			expect(Object.keys(state.memory.pairLastSeenAt).length).toBe(3);
		});
	});

	describe('Replay produces consistent state', () => {
		it('re-running recorded events from empty state reproduces final state', () => {
			// Record a sequence of events
			const events: Array<
				| { kind: 'discovery'; titleId: string; outcome: 'shelved' | 'rejected_seen' | 'rejected_unseen' | 'watchlist' }
				| { kind: 'compare'; winnerId: string; loserId: string; shelfId: string }
			> = [];

			// First pass: generate events and record final state
			let state1 = makeState({ catalogSize: 20 });

			// 5 discovery outcomes with deterministic results
			const discoveryOutcomes: Array<'shelved' | 'rejected_seen' | 'rejected_unseen' | 'watchlist'> = [
				'shelved',
				'shelved',
				'rejected_unseen',
				'shelved',
				'shelved'
			];
			for (let i = 0; i < 5; i++) {
				const prompt = discovery.generate(state1, undefined, rng);
				if (!prompt) break;

				const result: DiscoveryResult = {
					kind: 'discovery',
					titleId: prompt.titleId,
					outcome: discoveryOutcomes[i]
				};
				events.push({ kind: 'discovery', titleId: prompt.titleId, outcome: discoveryOutcomes[i] });

				const delta = discovery.apply(state1, prompt, result);
				state1 = applyDeltaToState(state1, delta);
			}

			// 3 A/B comparisons (left always wins for determinism)
			for (let i = 0; i < 3; i++) {
				const prompt = ab.generate(state1, undefined, rng);
				if (!prompt) break;

				const result: ABResult = {
					kind: 'compare',
					winnerId: prompt.leftId,
					loserId: prompt.rightId,
					shelfId: 'favorites'
				};
				events.push({
					kind: 'compare',
					winnerId: prompt.leftId,
					loserId: prompt.rightId,
					shelfId: 'favorites'
				});

				const delta = ab.apply(state1, prompt, result);
				state1 = applyDeltaToState(state1, delta);
			}

			// Second pass: replay events from scratch
			let state2 = makeState({ catalogSize: 20 });

			for (const event of events) {
				if (event.kind === 'discovery') {
					const prompt: DiscoveryPrompt = { kind: 'discovery', titleId: event.titleId };
					const result: DiscoveryResult = {
						kind: 'discovery',
						titleId: event.titleId,
						outcome: event.outcome
					};
					const delta = discovery.apply(state2, prompt, result);
					state2 = applyDeltaToState(state2, delta);
				} else {
					const prompt: ABPrompt = {
						kind: 'compare',
						leftId: event.winnerId,
						rightId: event.loserId,
						shelfId: event.shelfId as 'favorites'
					};
					const result: ABResult = {
						kind: 'compare',
						winnerId: event.winnerId,
						loserId: event.loserId,
						shelfId: event.shelfId as 'favorites'
					};
					const delta = ab.apply(state2, prompt, result);
					state2 = applyDeltaToState(state2, delta);
				}
			}

			// Compare final states
			// UserStates should match
			expect(state2.userStates.length).toBe(state1.userStates.length);
			for (const us1 of state1.userStates) {
				const us2 = state2.userStates.find((u) => u.titleId === us1.titleId);
				expect(us2).toBeDefined();
				expect(us2?.state).toBe(us1.state);
			}

			// Ratings should match (same titles, same relative ordering)
			expect(state2.ratings.length).toBe(state1.ratings.length);
			const sortedRatings1 = [...state1.ratings].sort((a, b) => b.rating - a.rating);
			const sortedRatings2 = [...state2.ratings].sort((a, b) => b.rating - a.rating);
			for (let i = 0; i < sortedRatings1.length; i++) {
				expect(sortedRatings2[i].titleId).toBe(sortedRatings1[i].titleId);
				// Ratings should be identical (same events, same algorithm)
				expect(sortedRatings2[i].rating).toBeCloseTo(sortedRatings1[i].rating, 5);
			}

			// Shelf order should match
			const shelf1 = state1.shelves.find((s) => s.id === 'favorites');
			const shelf2 = state2.shelves.find((s) => s.id === 'favorites');
			expect(shelf2?.orderedTitleIds).toEqual(shelf1?.orderedTitleIds);
		});
	});
});

// ============================================================================
// G) BOOTSTRAP SESSION BEHAVIOR
// ============================================================================
describe('G) Bootstrap session behavior', () => {
	it('skips remaining discovery blocks once threshold is reached', () => {
		let state = makeState({ shelvedCount: 0, catalogSize: 50 });
		const plan = composeSession(state, rng);

		expect(plan.bootstrapThreshold).toBe(12);

		const context = createContext(plan, rng);

		// Mark 12 titles as shelved via discovery
		for (let i = 0; i < 12; i++) {
			const prompt = generatePrompt(state, context);
			expect(prompt?.kind).toBe('discovery');
			if (!prompt || prompt.kind !== 'discovery') break;

			const result: DiscoveryResult = {
				kind: 'discovery',
				titleId: prompt.titleId,
				outcome: 'shelved'
			};
			const delta = applyResult(state, context, prompt, result);
			state = applyDeltaToState(state, delta);
		}

		// Verify we now have 12 seen
		const shelvedCount = state.userStates.filter((s) => s.state === 'shelved').length;
		expect(shelvedCount).toBe(12);

		// Next prompt should be A/B (skipping remaining discovery)
		const nextPrompt = generatePrompt(state, context);
		expect(nextPrompt?.kind).toBe('compare');
	});

	it('ends session without A/B if threshold not reached and discovery exhausted', () => {
		// Start with 0 seen and only 10 unrated titles (less than threshold 12)
		let state = makeState({ shelvedCount: 0, catalogSize: 10 });
		const plan = composeSession(state, rng);

		expect(plan.bootstrapThreshold).toBe(12);

		const context = createContext(plan, rng);

		// Mark all 10 titles as rejected_unseen (not shelved, so threshold not reached)
		for (let i = 0; i < 10; i++) {
			const prompt = generatePrompt(state, context);
			if (!prompt || prompt.kind !== 'discovery') break;

			const result: DiscoveryResult = {
				kind: 'discovery',
				titleId: prompt.titleId,
				outcome: 'rejected_unseen'
			};
			const delta = applyResult(state, context, prompt, result);
			state = applyDeltaToState(state, delta);
		}

		// Verify we have 0 seen
		const shelvedCount = state.userStates.filter((s) => s.state === 'shelved').length;
		expect(shelvedCount).toBe(0);

		// Next prompt should be null (session ends, can't do A/B without threshold)
		const nextPrompt = generatePrompt(state, context);
		expect(nextPrompt).toBe(null);
	});

	it('delivers up to 5 A/B prompts after threshold reached (gated by readiness)', () => {
		let state = makeState({ shelvedCount: 0, catalogSize: 50 });
		const plan = composeSession(state, rng);
		const context = createContext(plan, rng);

		// Mark 12 titles as shelved
		for (let i = 0; i < 12; i++) {
			const prompt = generatePrompt(state, context);
			if (!prompt || prompt.kind !== 'discovery') break;

			const result: DiscoveryResult = {
				kind: 'discovery',
				titleId: prompt.titleId,
				outcome: 'shelved'
			};
			const delta = applyResult(state, context, prompt, result);
			state = applyDeltaToState(state, delta);
		}

		// Count A/B prompts
		let abCount = 0;
		while (true) {
			const prompt = generatePrompt(state, context);
			if (!prompt) break;

			expect(prompt.kind).toBe('compare');
			abCount++;

			if (prompt.kind === 'compare') {
				const result: ABResult = {
					kind: 'compare',
					winnerId: prompt.leftId,
					loserId: prompt.rightId,
					shelfId: prompt.shelfId
				};
				const delta = applyResult(state, context, prompt, result);
				state = applyDeltaToState(state, delta);
			}
		}

		expect(abCount).toBeGreaterThanOrEqual(0);
		expect(abCount).toBeLessThanOrEqual(5);
	});
});
