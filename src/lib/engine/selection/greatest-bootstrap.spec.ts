/**
 * Tests for Greatest Bootstrap Selection
 *
 * Tests the boot phase detection, contender band logic, and challenger injection.
 */

import { describe, it, expect } from 'vitest';
import {
	isGreatestBootPhase,
	getContenderBandMax,
	computeRankWeight,
	computeChallengerWeight,
	selectGreatestBootFocus,
	selectChallenger,
	selectChallengerOpponent,
	shouldInjectChallenger
} from './greatest-bootstrap';
import { SeededRNG } from '../rng';
import { DEFAULT_ENGINE_CONFIG } from '../config';

describe('greatest-bootstrap', () => {
	const config = DEFAULT_ENGINE_CONFIG.greatestBootstrap;

	describe('isGreatestBootPhase', () => {
		it('returns true when comparisons < threshold', () => {
			expect(isGreatestBootPhase(0)).toBe(true);
			expect(isGreatestBootPhase(15)).toBe(true);
			expect(isGreatestBootPhase(29)).toBe(true);
		});

		it('returns false when comparisons >= threshold', () => {
			expect(isGreatestBootPhase(30)).toBe(false);
			expect(isGreatestBootPhase(50)).toBe(false);
			expect(isGreatestBootPhase(100)).toBe(false);
		});

		it('uses config threshold (30)', () => {
			expect(config.bootThreshold).toBe(30);
		});
	});

	describe('getContenderBandMax', () => {
		it('returns earlyBandMax (25) during boot phase', () => {
			expect(getContenderBandMax(0)).toBe(25);
			expect(getContenderBandMax(15)).toBe(25);
			expect(getContenderBandMax(29)).toBe(25);
		});

		it('returns postBootBandMax (50) after boot phase', () => {
			expect(getContenderBandMax(30)).toBe(50);
			expect(getContenderBandMax(50)).toBe(50);
			expect(getContenderBandMax(100)).toBe(50);
		});
	});

	describe('computeRankWeight', () => {
		it('computes weight = 1/sqrt(r+1) for 0-indexed rank', () => {
			// rank 0 -> r=1 -> weight = 1/sqrt(1) = 1
			expect(computeRankWeight(0)).toBeCloseTo(1.0, 5);
			// rank 3 -> r=4 -> weight = 1/sqrt(4) = 0.5
			expect(computeRankWeight(3)).toBeCloseTo(0.5, 5);
			// rank 8 -> r=9 -> weight = 1/sqrt(9) = 0.333
			expect(computeRankWeight(8)).toBeCloseTo(1 / 3, 5);
			// rank 24 -> r=25 -> weight = 1/sqrt(25) = 0.2
			expect(computeRankWeight(24)).toBeCloseTo(0.2, 5);
		});

		it('decreases monotonically with rank', () => {
			let prevWeight = Infinity;
			for (let rank = 0; rank < 50; rank++) {
				const weight = computeRankWeight(rank);
				expect(weight).toBeLessThan(prevWeight);
				prevWeight = weight;
			}
		});
	});

	describe('computeChallengerWeight', () => {
		it('computes weight = 1/(1+(r-bandMax)) for rank outside band', () => {
			const bandMax = 25;
			// rank 25 (just outside) -> distance=0 -> weight = 1/1 = 1
			expect(computeChallengerWeight(25, bandMax)).toBeCloseTo(1.0, 5);
			// rank 26 -> distance=1 -> weight = 1/2 = 0.5
			expect(computeChallengerWeight(26, bandMax)).toBeCloseTo(0.5, 5);
			// rank 34 -> distance=9 -> weight = 1/10 = 0.1
			expect(computeChallengerWeight(34, bandMax)).toBeCloseTo(0.1, 5);
		});

		it('applies floor of 0.10', () => {
			const bandMax = 25;
			// Far ranks should hit the floor
			expect(computeChallengerWeight(50, bandMax)).toBe(0.1);
			expect(computeChallengerWeight(100, bandMax)).toBe(0.1);
		});
	});

	describe('selectGreatestBootFocus', () => {
		function createFavoritesOrder(count: number): string[] {
			return Array.from({ length: count }, (_, i) => `title-${i}`);
		}

		it('selects from eligible titles within band', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 30)); // first 30 eligible
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const focusId = selectGreatestBootFocus(favoritesOrder, bandMax, eligible, rng);

			expect(focusId).not.toBeNull();
			const rank = parseInt(focusId!.split('-')[1]);
			expect(rank).toBeLessThan(bandMax);
		});

		it('returns null when no eligible titles in band', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(30, 50)); // none in top 25
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const focusId = selectGreatestBootFocus(favoritesOrder, bandMax, eligible, rng);

			expect(focusId).toBeNull();
		});

		it('biases selection toward top ranks (rank-weighted)', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 25)); // all top 25 eligible
			const bandMax = 25;

			const selectionCounts: Record<number, number> = {};
			for (let seed = 0; seed < 500; seed++) {
				const rng = new SeededRNG(seed * 1000);
				const focusId = selectGreatestBootFocus(favoritesOrder, bandMax, eligible, rng);
				if (focusId) {
					const rank = parseInt(focusId.split('-')[1]);
					selectionCounts[rank] = (selectionCounts[rank] || 0) + 1;
				}
			}

			// Top ranks should be selected more often
			const top5Count = [0, 1, 2, 3, 4].reduce(
				(sum, r) => sum + (selectionCounts[r] || 0),
				0
			);
			const bottom5Count = [20, 21, 22, 23, 24].reduce(
				(sum, r) => sum + (selectionCounts[r] || 0),
				0
			);

			expect(top5Count).toBeGreaterThan(bottom5Count);
		});
	});

	describe('selectChallenger', () => {
		function createFavoritesOrder(count: number): string[] {
			return Array.from({ length: count }, (_, i) => `title-${i}`);
		}

		it('selects from eligible titles outside band', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(25, 60)); // ranks 25-59 eligible
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const challengerId = selectChallenger(favoritesOrder, bandMax, eligible, rng);

			expect(challengerId).not.toBeNull();
			const rank = parseInt(challengerId!.split('-')[1]);
			expect(rank).toBeGreaterThanOrEqual(bandMax);
		});

		it('returns null when no eligible challengers', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 25)); // all in band, none outside
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const challengerId = selectChallenger(favoritesOrder, bandMax, eligible, rng);

			expect(challengerId).toBeNull();
		});

		it('biases selection toward band edge (decay weighting)', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(25, 100)); // ranks 25-99 eligible
			const bandMax = 25;

			const selectionCounts: Record<number, number> = {};
			for (let seed = 0; seed < 500; seed++) {
				const rng = new SeededRNG(seed * 1000);
				const challengerId = selectChallenger(favoritesOrder, bandMax, eligible, rng);
				if (challengerId) {
					const rank = parseInt(challengerId.split('-')[1]);
					selectionCounts[rank] = (selectionCounts[rank] || 0) + 1;
				}
			}

			// Ranks near band edge (25-30) should be selected more than distant ranks (90-99)
			const nearEdgeCount = [25, 26, 27, 28, 29, 30].reduce(
				(sum, r) => sum + (selectionCounts[r] || 0),
				0
			);
			const distantCount = [90, 91, 92, 93, 94, 95, 96, 97, 98, 99].reduce(
				(sum, r) => sum + (selectionCounts[r] || 0),
				0
			);

			expect(nearEdgeCount).toBeGreaterThan(distantCount);
		});
	});

	describe('selectChallengerOpponent', () => {
		function createFavoritesOrder(count: number): string[] {
			return Array.from({ length: count }, (_, i) => `title-${i}`);
		}

		it('selects from eligible titles within band', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 25)); // all top 25 eligible
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const opponentId = selectChallengerOpponent(
				favoritesOrder,
				bandMax,
				eligible,
				'title-30', // challenger
				rng
			);

			expect(opponentId).not.toBeNull();
			const rank = parseInt(opponentId!.split('-')[1]);
			expect(rank).toBeLessThan(bandMax);
		});

		it('excludes the challenger from selection', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 30)); // includes the "challenger"
			const bandMax = 25;
			const challengerId = 'title-10';

			for (let seed = 0; seed < 50; seed++) {
				const rng = new SeededRNG(seed * 1000);
				const opponentId = selectChallengerOpponent(
					favoritesOrder,
					bandMax,
					eligible,
					challengerId,
					rng
				);

				expect(opponentId).not.toBe(challengerId);
			}
		});

		it('biases toward middle/bottom of band (avoids always picking #1)', () => {
			const favoritesOrder = createFavoritesOrder(100);
			const eligible = new Set(favoritesOrder.slice(0, 25)); // all top 25 eligible
			const bandMax = 25;

			const selectionCounts: Record<number, number> = {};
			for (let seed = 0; seed < 500; seed++) {
				const rng = new SeededRNG(seed * 1000);
				const opponentId = selectChallengerOpponent(
					favoritesOrder,
					bandMax,
					eligible,
					'title-30',
					rng
				);
				if (opponentId) {
					const rank = parseInt(opponentId.split('-')[1]);
					selectionCounts[rank] = (selectionCounts[rank] || 0) + 1;
				}
			}

			// Ranks 10-24 should be selected, not just top ranks
			// Note: implementation samples from ranks 10-bandMax by default
			const middleBottomCount = Object.entries(selectionCounts)
				.filter(([rank]) => parseInt(rank) >= 10)
				.reduce((sum, [, count]) => sum + count, 0);

			// Most selections should be from middle/bottom
			const total = Object.values(selectionCounts).reduce((sum, c) => sum + c, 0);
			expect(middleBottomCount / total).toBeGreaterThan(0.5);
		});

		it('falls back to full band when middle/bottom is exhausted', () => {
			const favoritesOrder = createFavoritesOrder(100);
			// Only ranks 0-5 are eligible (none in middle/bottom)
			const eligible = new Set(favoritesOrder.slice(0, 6));
			const bandMax = 25;
			const rng = new SeededRNG(12345);

			const opponentId = selectChallengerOpponent(
				favoritesOrder,
				bandMax,
				eligible,
				'title-30',
				rng
			);

			// Should still return something from the fallback
			expect(opponentId).not.toBeNull();
			const rank = parseInt(opponentId!.split('-')[1]);
			expect(rank).toBeLessThan(6);
		});
	});

	describe('shouldInjectChallenger', () => {
		it('returns true approximately 10% of the time', () => {
			let trueCount = 0;
			const trials = 1000;

			for (let seed = 0; seed < trials; seed++) {
				const rng = new SeededRNG(seed * 1000);
				if (shouldInjectChallenger(rng)) {
					trueCount++;
				}
			}

			// Should be around 10% (with some variance)
			const rate = trueCount / trials;
			expect(rate).toBeGreaterThan(0.05);
			expect(rate).toBeLessThan(0.15);
		});

		it('uses config challengerRate (0.10)', () => {
			expect(config.challengerRate).toBe(0.1);
		});
	});

	describe('config values', () => {
		it('has correct boot threshold', () => {
			expect(config.bootThreshold).toBe(30);
		});

		it('has correct band sizes', () => {
			expect(config.earlyBandMax).toBe(25);
			expect(config.postBootBandMax).toBe(50);
		});

		it('has correct challenger config', () => {
			expect(config.challengerRate).toBe(0.1);
			expect(config.challengerWeightFloor).toBe(0.1);
		});
	});
});
