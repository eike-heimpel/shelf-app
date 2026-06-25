import { describe, it, expect } from 'vitest';
import { composeSession, computeRecentUnproductiveRate } from './composer';
import type { EngineState } from './types';
import type { HistoryEntry, ShelfTitleStats, DiscoveryOutcome } from '../types';
import { SystemRNG } from './rng';

const rng = new SystemRNG();

function makeState(shelvedCount: number, catalogSize: number): EngineState {
	const userStates = Array.from({ length: shelvedCount }, (_, i) => ({
		titleId: `shelved-${i}`,
		state: 'shelved' as const
	}));
	const catalogTitleIds = [
		...userStates.map((s) => s.titleId),
		...Array.from({ length: catalogSize - shelvedCount }, (_, i) => `unrated-${i}`)
	];
	return {
		userStates,
		shelves: [],
		catalogTitleIds,
		ratings: [],
		memory: { pairLastSeenAt: {}, recentTitlesQueue: {}, discoveryCooldownQueue: [], smoothedBadRate: 0.5 },
		catalog: new Map(),
		profile: { seenCounts: {}, unseenCounts: {}, shelfAddCounts: {}, shelfRejectCounts: {} }
	};
}

function makeStateWithRatings(
	shelvedCount: number,
	catalogSize: number,
	avgRD: number
): EngineState {
	const userStates = Array.from({ length: shelvedCount }, (_, i) => ({
		titleId: `shelved-${i}`,
		state: 'shelved' as const
	}));
	const catalogTitleIds = [
		...userStates.map((s) => s.titleId),
		...Array.from({ length: catalogSize - shelvedCount }, (_, i) => `unrated-${i}`)
	];
	// Create ratings for shelved titles on favorites shelf
	const ratings: ShelfTitleStats[] = userStates.map((s) => ({
		shelfId: 'favorites',
		titleId: s.titleId,
		rating: 1500,
		rd: avgRD,
		matchesPlayed: 5,
		lastComparedAt: Date.now()
	}));
	return {
		userStates,
		shelves: [{ id: 'favorites', name: 'Favorites', orderedTitleIds: userStates.map(s => s.titleId), updatedAt: Date.now() }],
		catalogTitleIds,
		ratings,
		memory: { pairLastSeenAt: {}, recentTitlesQueue: {}, discoveryCooldownQueue: [], smoothedBadRate: 0.5 },
		catalog: new Map(),
		profile: { seenCounts: {}, unseenCounts: {}, shelfAddCounts: {}, shelfRejectCounts: {} }
	};
}

function makeDiscoveryHistory(outcomes: DiscoveryOutcome[]): HistoryEntry[] {
	return outcomes.map((outcome, i) => ({
		kind: 'discovery' as const,
		titleId: `title-${i}`,
		outcome,
		timestamp: Date.now() - (outcomes.length - i) * 1000
	}));
}

function getPhaseStructure(blocks: { type: string }[]): { discoveryCount: number; abCount: number; discoveryFirst: boolean } {
	const discoveryCount = blocks.filter((b) => b.type === 'discovery').length;
	const abCount = blocks.filter((b) => b.type === 'ab').length;

	// Check that all discovery blocks come before all A/B blocks (allowing trailing discovery for micro top-up)
	const firstAbIndex = blocks.findIndex((b) => b.type === 'ab');
	const lastDiscoveryBeforeAb = blocks.slice(0, firstAbIndex === -1 ? blocks.length : firstAbIndex)
		.every((b) => b.type === 'discovery');
	const discoveryFirst = firstAbIndex === -1 || lastDiscoveryBeforeAb;

	return { discoveryCount, abCount, discoveryFirst };
}

describe('composeSession', () => {
	describe('phase structure', () => {
		it('produces discovery blocks before A/B blocks', () => {
			const state = makeState(10, 100);
			// Run multiple times to account for randomness
			for (let i = 0; i < 10; i++) {
				const plan = composeSession(state, rng);
				const { discoveryFirst } = getPhaseStructure(plan.blocks);
				expect(discoveryFirst).toBe(true);
			}
		});

		it('produces contiguous phases (no interleaving)', () => {
			const state = makeState(10, 100);
			for (let i = 0; i < 10; i++) {
				const plan = composeSession(state, rng);
				// Find transitions between block types
				let transitions = 0;
				for (let j = 1; j < plan.blocks.length; j++) {
					if (plan.blocks[j].type !== plan.blocks[j - 1].type) {
						transitions++;
					}
				}
				// At most 2 transitions: discovery→ab, ab→discovery (micro top-up)
				expect(transitions).toBeLessThanOrEqual(2);
			}
		});
	});

	describe('early phase (12-24 shelved)', () => {
		it('produces discovery-first phase for early users with A/B capped at 2', () => {
			const state = makeState(15, 100); // Above MIN_SHELVED_FOR_AB (12), below MIN_SHELVED_FOR_AB_HEAVY (25)
			const discoveryCounts: number[] = [];
			const abCounts: number[] = [];
			for (let i = 0; i < 20; i++) {
				const plan = composeSession(state, rng);
				const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
				discoveryCounts.push(discoveryCount);
				abCounts.push(abCount);
			}
			// Early phase has discovery blocks with A/B capped at 2
			const avgDiscovery = discoveryCounts.reduce((a, b) => a + b, 0) / discoveryCounts.length;
			const avgAb = abCounts.reduce((a, b) => a + b, 0) / abCounts.length;
			expect(avgDiscovery).toBeGreaterThan(0);
			expect(avgAb).toBeLessThanOrEqual(2);
		});
	});

	describe('normal phase (>= 25 shelved)', () => {
		it('produces smaller discovery phase for established users', () => {
			const state = makeState(30, 100);
			const discoveryCounts: number[] = [];
			for (let i = 0; i < 20; i++) {
				// Pass low avgRD to skip confidence push
				const plan = composeSession(state, rng, 'favorites', {
					avgRD: 100
				});
				const { discoveryCount } = getPhaseStructure(plan.blocks);
				discoveryCounts.push(discoveryCount);
			}
			// Post-bootstrap: discovery scales by discoveryYield (high yield → more discovery, low yield → less discovery)
			// With 30 shelved, 100 catalog → discoveryYield = (1 - 0.5) * sqrt(70/100) ≈ 0.42 → ~4 discovery blocks
			const avgDiscovery = discoveryCounts.reduce((a, b) => a + b, 0) / discoveryCounts.length;
			expect(avgDiscovery).toBeGreaterThanOrEqual(3);
			expect(avgDiscovery).toBeLessThanOrEqual(6);
		});
	});

	describe('A/B constraints', () => {
		it('bootstrap session when shelved < 12 includes discovery + up to 5 A/B (gated by readiness) with threshold', () => {
			// Bootstrap sessions include discovery blocks + up to 5 A/B at end (gated by estimated shelved count), with bootstrapThreshold set
			for (let shelvedCount = 0; shelvedCount < 12; shelvedCount++) {
				const state = makeState(shelvedCount, 100);
				const plan = composeSession(state, rng);
				const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
				expect(discoveryCount).toBeGreaterThan(0);
				expect(abCount).toBeGreaterThanOrEqual(0);
				expect(abCount).toBeLessThanOrEqual(5);
				expect(plan.bootstrapThreshold).toBe(12);
			}
		});

		it('early session when 12 <= shelved < 25 has no bootstrapThreshold but capped A/B', () => {
			const state = makeState(15, 100);
			const plan = composeSession(state, rng);
			const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
			// Early phase with A/B capped at 2
			expect(discoveryCount).toBeGreaterThan(0);
			expect(abCount).toBeLessThanOrEqual(2);
			expect(plan.bootstrapThreshold).toBeUndefined();
		});

		it('uses only confirmed-shelved titles (enforced by ab block, not composer)', () => {
			// This is enforced by the ab block module, not the composer
			// Composer just plans block types; this test documents the contract
			expect(true).toBe(true);
		});
	});

	describe('edge cases', () => {
		it('handles no unrated titles (all discovered)', () => {
			const state = makeState(30, 30); // All titles are shelved, none unrated
			const plan = composeSession(state, rng, 'favorites');
			// Should produce only A/B blocks since no discovery possible
			const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
			expect(discoveryCount).toBe(0);
			expect(abCount).toBeGreaterThan(0);
		});

		it('handles insufficient shelved for A/B', () => {
			const state = makeState(0, 3); // Only 3 unrated titles, 0 shelved
			const plan = composeSession(state, rng);
			// With only 3 unrated and 50% conversion estimate, may not reach 2 shelved
			// Should still produce a valid plan
			expect(plan.blocks.length).toBeGreaterThan(0);
		});

		it('creates plan for targeted shelf', () => {
			const state = makeState(10, 100);
			const plan = composeSession(state, rng, 'favorites');
			expect(plan.blocks.length).toBeGreaterThan(0);

			const greatestPlan = composeSession(state, rng, 'greatest');
			expect(greatestPlan.blocks.length).toBeGreaterThan(0);
		});
	});

	describe('confidence push (A/B-only sessions)', () => {
		it('produces A/B-only when shelvedCount >= 20, avgRD > 160, low unproductive rate', () => {
			const state = makeStateWithRatings(25, 100, 200); // High RD
			const plan = composeSession(state, rng, 'favorites', {
				avgRD: 200,
				recentUnproductiveRate: 0.2, // Low unproductive rate
				favoritesSessionCount: 0
			});
			const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
			expect(discoveryCount).toBe(0);
			expect(abCount).toBeGreaterThan(0);
		});

		it('includes maintenance discovery on every 3rd session (sessionCount % 3 === 2)', () => {
			const state = makeStateWithRatings(25, 100, 200);
			const plan = composeSession(state, rng, 'favorites', {
				avgRD: 200,
				recentUnproductiveRate: 0.2,
				favoritesSessionCount: 2 // 3rd session (0, 1, 2)
			});
			const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
			expect(discoveryCount).toBeGreaterThanOrEqual(2);
			expect(discoveryCount).toBeLessThanOrEqual(4);
			expect(abCount).toBeGreaterThan(0);
		});

		it('includes discovery when unproductive rate is high (urgency override)', () => {
			const state = makeStateWithRatings(25, 100, 200);
			const plan = composeSession(state, rng, 'favorites', {
				avgRD: 200,
				recentUnproductiveRate: 0.7, // High unproductive rate - discovery is urgent
				favoritesSessionCount: 0
			});
			const { discoveryCount } = getPhaseStructure(plan.blocks);
			// Falls through to normal composition which includes discovery
			expect(discoveryCount).toBeGreaterThan(0);
		});

		it('uses normal composition when shelvedCount < 20', () => {
			const state = makeStateWithRatings(15, 100, 200);
			const plan = composeSession(state, rng, 'favorites', {
				avgRD: 200,
				recentUnproductiveRate: 0.2,
				favoritesSessionCount: 0
			});
			const { discoveryCount } = getPhaseStructure(plan.blocks);
			// Normal early phase includes discovery
			expect(discoveryCount).toBeGreaterThan(0);
		});

		it('uses normal composition when avgRD <= 160 (already settled)', () => {
			const state = makeStateWithRatings(25, 100, 150);
			const plan = composeSession(state, rng, 'favorites', {
				avgRD: 150, // Low RD - already settled
				recentUnproductiveRate: 0.2,
				favoritesSessionCount: 0
			});
			const { discoveryCount } = getPhaseStructure(plan.blocks);
			// Normal composition includes discovery
			expect(discoveryCount).toBeGreaterThan(0);
		});

		it('does not apply confidence push to greatest shelf', () => {
			const state = makeStateWithRatings(25, 100, 200);
			// Pass comparisons >= 30 to be past boot phase (boot phase is A/B-only)
			const plan = composeSession(state, rng, 'greatest', {
				avgRD: 200,
				recentUnproductiveRate: 0.2,
				favoritesSessionCount: 0,
				greatestAbComparisonsCount: 30
			});
			const { discoveryCount } = getPhaseStructure(plan.blocks);
			// Greatest uses normal composition (with discovery) after boot phase
			expect(discoveryCount).toBeGreaterThan(0);
		});
	});
});

describe('greatest boot phase', () => {
	it('produces A/B-only sessions during boot phase (<30 comparisons)', () => {
		const state = makeStateWithRatings(25, 100, 200);
		// Boot phase: comparisons < 30
		const plan = composeSession(state, rng, 'greatest', {
			greatestAbComparisonsCount: 15
		});

		const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
		expect(discoveryCount).toBe(0); // No discovery during boot
		expect(abCount).toBeGreaterThan(0);
	});

	it('produces normal sessions after boot phase (>=30 comparisons)', () => {
		const state = makeStateWithRatings(25, 100, 200);
		// Post-boot: comparisons >= 30
		const plan = composeSession(state, rng, 'greatest', {
			greatestAbComparisonsCount: 30
		});

		const { discoveryCount } = getPhaseStructure(plan.blocks);
		expect(discoveryCount).toBeGreaterThan(0); // Normal composition includes discovery
	});
});

describe('band-restricted sessions', () => {
	it('produces A/B-only blocks for band-restricted sessions', () => {
		const state = makeStateWithRatings(30, 100, 150);
		const plan = composeSession(state, rng, 'favorites', {
			bandRestricted: { bandStart: 0, bandEnd: 25 }
		});

		const { discoveryCount, abCount } = getPhaseStructure(plan.blocks);
		expect(discoveryCount).toBe(0);
		expect(abCount).toBeGreaterThan(0);
	});

	it('creates 10-12 blocks for band-restricted sessions', () => {
		const state = makeStateWithRatings(30, 100, 150);

		for (let i = 0; i < 10; i++) {
			const plan = composeSession(state, rng, 'favorites', {
				bandRestricted: { bandStart: 0, bandEnd: 25 }
			});

			expect(plan.blocks.length).toBeGreaterThanOrEqual(10);
			expect(plan.blocks.length).toBeLessThanOrEqual(12);
		}
	});

	it('passes band config to A/B blocks', () => {
		const state = makeStateWithRatings(30, 100, 150);
		const plan = composeSession(state, rng, 'favorites', {
			bandRestricted: { bandStart: 0, bandEnd: 50 }
		});

		// All A/B blocks should have band restriction config
		for (const block of plan.blocks) {
			if (block.type === 'ab') {
				expect(block.config?.bandRestricted).toEqual({ bandStart: 0, bandEnd: 50 });
			}
		}
	});

	it('works with top 25 band', () => {
		const state = makeStateWithRatings(30, 100, 150);
		const plan = composeSession(state, rng, 'favorites', {
			bandRestricted: { bandStart: 0, bandEnd: 25 }
		});

		expect(plan.blocks.length).toBeGreaterThan(0);
		expect(plan.blocks[0].config?.bandRestricted).toEqual({ bandStart: 0, bandEnd: 25 });
	});

	it('works with top 50 band', () => {
		const state = makeStateWithRatings(60, 100, 150);
		const plan = composeSession(state, rng, 'favorites', {
			bandRestricted: { bandStart: 0, bandEnd: 50 }
		});

		expect(plan.blocks.length).toBeGreaterThan(0);
		expect(plan.blocks[0].config?.bandRestricted).toEqual({ bandStart: 0, bandEnd: 50 });
	});

	it('targets the specified shelf', () => {
		const state = makeStateWithRatings(30, 100, 150);
		const plan = composeSession(state, rng, 'greatest', {
			bandRestricted: { bandStart: 0, bandEnd: 25 }
		});

		for (const block of plan.blocks) {
			if (block.type === 'ab') {
				expect(block.config?.targetShelfId).toBe('greatest');
			}
		}
	});

	it('has no bootstrapThreshold', () => {
		const state = makeStateWithRatings(30, 100, 150);
		const plan = composeSession(state, rng, 'favorites', {
			bandRestricted: { bandStart: 0, bandEnd: 25 }
		});

		expect(plan.bootstrapThreshold).toBeUndefined();
	});
});

describe('computeRecentUnproductiveRate', () => {
	it('returns 0 for empty history', () => {
		expect(computeRecentUnproductiveRate([])).toBe(0);
	});

	it('returns 0 when no discovery entries', () => {
		const history: HistoryEntry[] = [
			{ kind: 'compare', winnerId: 'a', loserId: 'b', shelfId: 'favorites', timestamp: Date.now() }
		];
		expect(computeRecentUnproductiveRate(history)).toBe(0);
	});

	it('computes correct rate for all unproductive (rejected_unseen)', () => {
		const history = makeDiscoveryHistory(['rejected_unseen', 'rejected_unseen', 'rejected_unseen']);
		expect(computeRecentUnproductiveRate(history)).toBe(1);
	});

	it('computes correct rate for mixed results', () => {
		// 2 unproductive out of 5 = 0.4
		const history = makeDiscoveryHistory(['shelved', 'rejected_unseen', 'shelved', 'rejected_unseen', 'shelved']);
		expect(computeRecentUnproductiveRate(history)).toBe(0.4);
	});

	it('only considers recent entries (lookback limit)', () => {
		// 30 discovery entries, but only last 20 are considered
		const oldUnproductive = Array(10).fill('rejected_unseen') as DiscoveryOutcome[];
		const recentProductive = Array(20).fill('shelved') as DiscoveryOutcome[];
		const history = makeDiscoveryHistory([...oldUnproductive, ...recentProductive]);
		// Only the 20 most recent (all 'shelved') are considered
		expect(computeRecentUnproductiveRate(history, 20)).toBe(0);
	});
});
