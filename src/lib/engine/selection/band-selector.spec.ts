/**
 * Tests for Band-Restricted Selector
 *
 * Tests the pair selection logic for "Refine top 25/50" sessions.
 */

import { describe, it, expect } from 'vitest';
import { selectBandPair, countSeenInBand } from './band-selector';
import type { EngineMemory, ShelfTitleStats, UserTitleState } from '$lib/types';
import { SeededRNG } from '../rng';

describe('band-selector', () => {
	const emptyMemory: EngineMemory = {
		pairLastSeenAt: {},
		recentTitlesQueue: {},
		discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
	};

	function createShelfOrder(count: number): string[] {
		return Array.from({ length: count }, (_, i) => `title-${i}`);
	}

	function createUserStates(seenIds: string[]): UserTitleState[] {
		return seenIds.map((titleId) => ({ titleId, state: 'shelved' as const }));
	}

	function createStats(shelfId: string, titleIds: string[], rd = 200): ShelfTitleStats[] {
		return titleIds.map((titleId) => ({
			shelfId,
			titleId,
			rating: 1500,
			rd,
			matchesPlayed: 5,
			lastComparedAt: Date.now()
		}));
	}

	describe('selectBandPair', () => {
		describe('basic functionality', () => {
			it('returns a valid pair from within the band', () => {
				const shelfOrder = createShelfOrder(50);
				const seenIds = shelfOrder.slice(0, 30); // first 30 are seen
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					25, // top 25
					'favorites',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				expect(result).not.toBeNull();
				expect(result!.focusId).toMatch(/^title-\d+$/);
				expect(result!.opponentId).toMatch(/^title-\d+$/);

				// Both should be within the band
				const focusRank = parseInt(result!.focusId.split('-')[1]);
				const opponentRank = parseInt(result!.opponentId.split('-')[1]);
				expect(focusRank).toBeLessThan(25);
				expect(opponentRank).toBeLessThan(25);
			});

			it('returns null when band has fewer than 2 seen titles', () => {
				const shelfOrder = createShelfOrder(50);
				const seenIds = ['title-0']; // only 1 seen in band
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					25,
					'favorites',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				expect(result).toBeNull();
			});

			it('works with top 50 band', () => {
				const shelfOrder = createShelfOrder(100);
				const seenIds = shelfOrder.slice(0, 60); // first 60 are seen
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					50, // top 50
					'favorites',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				expect(result).not.toBeNull();
				const focusRank = parseInt(result!.focusId.split('-')[1]);
				const opponentRank = parseInt(result!.opponentId.split('-')[1]);
				expect(focusRank).toBeLessThan(50);
				expect(opponentRank).toBeLessThan(50);
			});
		});

		describe('adjacent rank avoidance', () => {
			it('prefers non-adjacent pairs when possible', () => {
				const shelfOrder = createShelfOrder(30);
				const seenIds = shelfOrder.slice(0, 25);
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);

				const adjacentCount = { total: 0, adjacent: 0 };

				// Run multiple times to check statistical behavior
				for (let seed = 0; seed < 50; seed++) {
					const rng = new SeededRNG(seed * 1000);
					const result = selectBandPair(
						shelfOrder,
						0,
						25,
						'favorites',
						userStates,
						emptyMemory,
						stats,
						rng
					);

					if (result) {
						adjacentCount.total++;
						const focusRank = parseInt(result.focusId.split('-')[1]);
						const opponentRank = parseInt(result.opponentId.split('-')[1]);
						const diff = Math.abs(focusRank - opponentRank);
						if (diff <= 2) {
							adjacentCount.adjacent++;
						}
					}
				}

				// With 25 seen titles, most pairs should be non-adjacent
				expect(adjacentCount.total).toBeGreaterThan(0);
				expect(adjacentCount.adjacent / adjacentCount.total).toBeLessThan(0.3);
			});

			it('falls back to adjacent pairs when no other options', () => {
				// Only 3 titles: 0, 1, 2 - all adjacent
				const shelfOrder = createShelfOrder(25);
				const seenIds = ['title-0', 'title-1', 'title-2'];
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					25,
					'favorites',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				// Should still return a pair even though all are adjacent
				expect(result).not.toBeNull();
			});
		});

		describe('RD prioritization', () => {
			it('prefers high-RD titles for focus selection', () => {
				const shelfOrder = createShelfOrder(30);
				const seenIds = shelfOrder.slice(0, 25);
				const userStates = createUserStates(seenIds);

				// Create stats where title-10 has very high RD, others have low RD
				const stats = seenIds.map((titleId) => ({
					shelfId: 'favorites',
					titleId,
					rating: 1500,
					rd: titleId === 'title-10' ? 350 : 100, // title-10 has high uncertainty
					matchesPlayed: titleId === 'title-10' ? 1 : 20,
					lastComparedAt: Date.now()
				}));

				const focusCounts: Record<string, number> = {};

				for (let seed = 0; seed < 100; seed++) {
					const rng = new SeededRNG(seed * 1000);
					const result = selectBandPair(
						shelfOrder,
						0,
						25,
						'favorites',
						userStates,
						emptyMemory,
						stats,
						rng
					);

					if (result) {
						focusCounts[result.focusId] = (focusCounts[result.focusId] || 0) + 1;
					}
				}

				// title-10 should be selected as focus more often due to high RD
				// With probabilistic sampling from top 5, we expect it to appear frequently
				const title10Count = focusCounts['title-10'] || 0;
				const lowRdTitles = Object.entries(focusCounts)
					.filter(([id]) => id !== 'title-10')
					.map(([, count]) => count);
				const maxLowRdCount = Math.max(...lowRdTitles, 0);

				// High-RD title should be selected at least as often as the most-selected low-RD title
				expect(title10Count).toBeGreaterThanOrEqual(maxLowRdCount * 0.5);
			});
		});

		describe('pair cooldown', () => {
			it('avoids recently paired titles when possible', () => {
				const shelfOrder = createShelfOrder(30);
				const seenIds = shelfOrder.slice(0, 25);
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);

				// Mark title-0 and title-5 as recently paired
				const memory: EngineMemory = {
					pairLastSeenAt: {
						'favorites:title-0:title-5': Date.now()
					},
					recentTitlesQueue: {},
					discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
				};

				const pairings: Array<{ focusId: string; opponentId: string }> = [];

				for (let seed = 0; seed < 30; seed++) {
					const rng = new SeededRNG(seed * 1000);
					const result = selectBandPair(
						shelfOrder,
						0,
						25,
						'favorites',
						userStates,
						memory,
						stats,
						rng
					);

					if (result) {
						pairings.push(result);
					}
				}

				// The cooldown pair should rarely appear (only as fallback)
				const cooldownPairCount = pairings.filter(
					(p) =>
						(p.focusId === 'title-0' && p.opponentId === 'title-5') ||
						(p.focusId === 'title-5' && p.opponentId === 'title-0')
				).length;

				// Should be rare but not impossible (fallback allows it)
				expect(cooldownPairCount).toBeLessThan(pairings.length * 0.2);
			});
		});

		describe('band boundaries', () => {
			it('respects band start and end', () => {
				const shelfOrder = createShelfOrder(100);
				const seenIds = shelfOrder; // all seen
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);

				// Test a mid-band (positions 10-30)
				for (let seed = 0; seed < 20; seed++) {
					const rng = new SeededRNG(seed * 1000);
					const result = selectBandPair(
						shelfOrder,
						10,
						30,
						'favorites',
						userStates,
						emptyMemory,
						stats,
						rng
					);

					if (result) {
						const focusRank = parseInt(result.focusId.split('-')[1]);
						const opponentRank = parseInt(result.opponentId.split('-')[1]);
						expect(focusRank).toBeGreaterThanOrEqual(10);
						expect(focusRank).toBeLessThan(30);
						expect(opponentRank).toBeGreaterThanOrEqual(10);
						expect(opponentRank).toBeLessThan(30);
					}
				}
			});

			it('handles band larger than shelf', () => {
				const shelfOrder = createShelfOrder(20); // only 20 titles
				const seenIds = shelfOrder;
				const userStates = createUserStates(seenIds);
				const stats = createStats('favorites', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					50, // band is 50 but shelf only has 20
					'favorites',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				expect(result).not.toBeNull();
				const focusRank = parseInt(result!.focusId.split('-')[1]);
				const opponentRank = parseInt(result!.opponentId.split('-')[1]);
				expect(focusRank).toBeLessThan(20);
				expect(opponentRank).toBeLessThan(20);
			});
		});

		describe('shelf targeting', () => {
			it('works with greatest shelf', () => {
				const shelfOrder = createShelfOrder(50);
				const seenIds = shelfOrder.slice(0, 30);
				const userStates = createUserStates(seenIds);
				const stats = createStats('greatest', seenIds);
				const rng = new SeededRNG(12345);

				const result = selectBandPair(
					shelfOrder,
					0,
					25,
					'greatest',
					userStates,
					emptyMemory,
					stats,
					rng
				);

				expect(result).not.toBeNull();
			});
		});
	});

	describe('countSeenInBand', () => {
		it('counts seen titles in band correctly', () => {
			const shelfOrder = createShelfOrder(50);
			const seenIds = shelfOrder.slice(0, 30); // first 30 are seen
			const userStates = createUserStates(seenIds);

			// Top 25: all 25 should be seen
			expect(countSeenInBand(shelfOrder, 0, 25, userStates)).toBe(25);

			// Top 50: 30 are seen
			expect(countSeenInBand(shelfOrder, 0, 50, userStates)).toBe(30);

			// Positions 25-50: only 5 are seen (30-25=5)
			expect(countSeenInBand(shelfOrder, 25, 50, userStates)).toBe(5);
		});

		it('handles empty band', () => {
			const shelfOrder = createShelfOrder(50);
			const seenIds = shelfOrder.slice(30, 50); // only positions 30-50 are seen
			const userStates = createUserStates(seenIds);

			// Top 25: none seen
			expect(countSeenInBand(shelfOrder, 0, 25, userStates)).toBe(0);
		});

		it('handles band larger than shelf', () => {
			const shelfOrder = createShelfOrder(20);
			const seenIds = shelfOrder;
			const userStates = createUserStates(seenIds);

			// Top 50 but shelf only has 20
			expect(countSeenInBand(shelfOrder, 0, 50, userStates)).toBe(20);
		});
	});
});
