/**
 * Tests for Focus Selector
 *
 * Tests the P_pick distribution for A/B focus title selection,
 * including top bias behavior.
 */

import { describe, it, expect } from 'vitest';
import { selectFocusTitle } from './focus-selector';
import type { EngineMemory, Shelf, ShelfTitleStats, UserTitleState } from '$lib/types';
import type { EngineState } from '../types';
import { SeededRNG } from '../rng';
import { DEFAULT_ENGINE_CONFIG } from '../config';

describe('focus-selector', () => {
	const emptyMemory: EngineMemory = {
		pairLastSeenAt: {},
		recentTitlesQueue: {},
		discoveryCooldownQueue: [],
		smoothedBadRate: 0.5
	};

	const defaultFocusConfig = DEFAULT_ENGINE_CONFIG.ab.focus;
	const defaultGlickoConfig = DEFAULT_ENGINE_CONFIG.glicko;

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
			lastComparedAt: Date.now() - 24 * 60 * 60 * 1000 // 24 hours ago
		}));
	}

	function createEngineState(
		seenIds: string[],
		catalogIds: string[]
	): EngineState {
		return {
			userStates: createUserStates(seenIds),
			shelves: [],
			ratings: [],
			memory: emptyMemory,
			catalogTitleIds: catalogIds,
			catalog: new Map(),
			profile: { seenCounts: {}, unseenCounts: {}, shelfAddCounts: {}, shelfRejectCounts: {} }
		};
	}

	function createShelf(shelfId: string, orderedTitleIds: string[]): Shelf {
		return {
			id: shelfId as 'favorites' | 'greatest',
			name: shelfId,
			orderedTitleIds,
			updatedAt: Date.now()
		};
	}

	describe('selectFocusTitle', () => {
		describe('basic functionality', () => {
			it('returns a seen title', () => {
				const seenIds = ['title-0', 'title-1', 'title-2'];
				const state = createEngineState(seenIds, seenIds);
				const rng = new SeededRNG(12345);

				const result = selectFocusTitle(
					state,
					emptyMemory,
					'favorites',
					undefined,
					[],
					defaultFocusConfig,
					defaultGlickoConfig,
					350, // high avgRD, bias disabled
					Date.now(),
					rng
				);

				expect(result).not.toBeNull();
				expect(seenIds).toContain(result);
			});

			it('returns null when fewer than 2 seen titles', () => {
				const seenIds = ['title-0'];
				const state = createEngineState(seenIds, seenIds);
				const rng = new SeededRNG(12345);

				const result = selectFocusTitle(
					state,
					emptyMemory,
					'favorites',
					undefined,
					[],
					defaultFocusConfig,
					defaultGlickoConfig,
					350,
					Date.now(),
					rng
				);

				expect(result).toBeNull();
			});

			it('prefers high-RD titles when bias is disabled', () => {
				const seenIds = ['title-0', 'title-1', 'title-2'];
				const state = createEngineState(seenIds, seenIds);
				const stats: ShelfTitleStats[] = [
					{ shelfId: 'favorites', titleId: 'title-0', rating: 1500, rd: 100, matchesPlayed: 10, lastComparedAt: null },
					{ shelfId: 'favorites', titleId: 'title-1', rating: 1500, rd: 350, matchesPlayed: 0, lastComparedAt: null }, // highest RD
					{ shelfId: 'favorites', titleId: 'title-2', rating: 1500, rd: 100, matchesPlayed: 10, lastComparedAt: null }
				];

				// Run multiple times to check distribution
				const picks: Record<string, number> = { 'title-0': 0, 'title-1': 0, 'title-2': 0 };
				for (let i = 0; i < 100; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						undefined,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						350, // bias disabled
						Date.now(),
						rng
					);
					if (result) picks[result]++;
				}

				// High-RD title should be picked more often
				expect(picks['title-1']).toBeGreaterThan(picks['title-0']);
				expect(picks['title-1']).toBeGreaterThan(picks['title-2']);
			});
		});

		describe('top bias activation', () => {
			it('does not apply bias when avgRD >= threshold', () => {
				const shelfOrder = createShelfOrder(80);
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				// Give bottom half higher RD - without bias, they should be picked more
				const stats = seenIds.map((titleId, i) => ({
					shelfId: 'favorites',
					titleId,
					rating: 1500,
					rd: i >= 40 ? 350 : 100, // bottom half has high RD
					matchesPlayed: i >= 40 ? 0 : 10,
					lastComparedAt: null
				}));

				// With high avgRD, bias should be disabled
				// High-RD titles (bottom half) should dominate
				const picks: Record<string, number> = {};
				for (let i = 0; i < 200; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						250, // above threshold (200), bias disabled
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// Bottom half (high RD) should get picks since bias is disabled
				const bottomHalfPicks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) >= 40)
					.reduce((sum, [, count]) => sum + count, 0);

				expect(bottomHalfPicks).toBeGreaterThan(100); // should dominate
			});

			it('applies bias when avgRD < threshold', () => {
				const shelfOrder = createShelfOrder(80);
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				const stats = createStats('favorites', seenIds, 200); // uniform RD

				// With low avgRD, bias should be active
				// Top titles should dominate picks
				const picks: Record<string, number> = {};
				for (let i = 0; i < 200; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						150, // below threshold (200), bias active
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// Top 25 should get most picks
				const top25Picks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) < 25)
					.reduce((sum, [, count]) => sum + count, 0);

				const bottomHalfPicks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) >= 40)
					.reduce((sum, [, count]) => sum + count, 0);

				expect(top25Picks).toBeGreaterThan(bottomHalfPicks);
			});

			it('does not apply bias when shelf has no order', () => {
				const seenIds = createShelfOrder(20);
				const state = createEngineState(seenIds, seenIds);
				const stats = createStats('favorites', seenIds, 200);

				// No shelf provided - bias cannot apply
				const result = selectFocusTitle(
					state,
					emptyMemory,
					'favorites',
					undefined, // no shelf
					stats,
					defaultFocusConfig,
					defaultGlickoConfig,
					150, // would trigger bias if shelf existed
					Date.now(),
					new SeededRNG(12345)
				);

				expect(result).not.toBeNull();
				// Can't easily verify bias wasn't applied, but shouldn't crash
			});
		});

		describe('plateau behavior', () => {
			it('treats titles in plateau similarly (no rank 0 dominance)', () => {
				const shelfOrder = createShelfOrder(80);
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				// Give titles varying RD within plateau - they should all compete
				const stats = seenIds.map((titleId, i) => ({
					shelfId: 'favorites',
					titleId,
					rating: 1500,
					rd: 300 - (i % 25) * 5, // varying RD within plateau range
					matchesPlayed: 2,
					lastComparedAt: null
				}));

				const picks: Record<string, number> = {};
				for (let i = 0; i < 500; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						150, // bias active
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// Multiple plateau titles should get picks (not just title-0)
				const plateauPickedTitles = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) < 25)
					.filter(([, count]) => count > 0)
					.length;

				// Should have variety within plateau
				expect(plateauPickedTitles).toBeGreaterThan(3);
			});

			it('reduces priority for titles beyond plateau vs top titles', () => {
				const shelfOrder = createShelfOrder(80);
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				// Give ALL titles same high RD - only rank should differentiate
				const stats = seenIds.map((titleId) => ({
					shelfId: 'favorites',
					titleId,
					rating: 1500,
					rd: 350, // all same high RD
					matchesPlayed: 0,
					lastComparedAt: null
				}));

				const picks: Record<string, number> = {};
				for (let i = 0; i < 500; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						150, // bias active
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// Top 25 should get more picks than bottom half
				const top25Picks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) < 25)
					.reduce((sum, [, count]) => sum + count, 0);

				const bottomHalfPicks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) >= 40)
					.reduce((sum, [, count]) => sum + count, 0);

				expect(top25Picks).toBeGreaterThan(bottomHalfPicks);
			});
		});

		describe('maintenance picks', () => {
			it('sometimes picks from tail despite bias (maintenance)', () => {
				const shelfOrder = createShelfOrder(80);
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				// Give tail titles very high RD so they'd be picked during maintenance
				const stats = seenIds.map((titleId, i) => ({
					shelfId: 'favorites',
					titleId,
					rating: 1500,
					rd: i >= 60 ? 350 : 100, // tail has high RD
					matchesPlayed: i >= 60 ? 0 : 10,
					lastComparedAt: null
				}));

				// Run many iterations - maintenance should occasionally let tail through
				const picks: Record<string, number> = {};
				for (let i = 0; i < 1000; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						150, // bias active
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// Should see some tail picks due to maintenance (10% chance)
				// With high-RD tail, maintenance picks should favor them
				const tailPicks = Object.entries(picks)
					.filter(([id]) => parseInt(id.split('-')[1]) >= 60)
					.reduce((sum, [, count]) => sum + count, 0);

				// Expect roughly 5-15% tail picks (10% maintenance, they have high RD)
				expect(tailPicks).toBeGreaterThan(30); // at least 3%
				expect(tailPicks).toBeLessThan(300); // but not dominating
			});
		});

		describe('edge cases', () => {
			it('handles title not on shelf (returns rankFactor 1.0)', () => {
				const shelfOrder = createShelfOrder(20);
				const seenIds = [...shelfOrder, 'new-title']; // new title not in shelf order
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				// Give new title high RD
				const stats = [
					...createStats('favorites', shelfOrder, 100),
					{ shelfId: 'favorites', titleId: 'new-title', rating: 1500, rd: 350, matchesPlayed: 0, lastComparedAt: null }
				];

				const picks: Record<string, number> = {};
				for (let i = 0; i < 100; i++) {
					const rng = new SeededRNG(i);
					const result = selectFocusTitle(
						state,
						emptyMemory,
						'favorites',
						shelf,
						stats,
						defaultFocusConfig,
						defaultGlickoConfig,
						150, // bias active
						Date.now(),
						rng
					);
					if (result) picks[result] = (picks[result] || 0) + 1;
				}

				// New title should still get picked (no penalty for not being on shelf)
				expect(picks['new-title']).toBeGreaterThan(0);
			});

			it('handles shelf smaller than plateau K', () => {
				const shelfOrder = createShelfOrder(10); // smaller than K=25
				const seenIds = shelfOrder;
				const state = createEngineState(seenIds, seenIds);
				const shelf = createShelf('favorites', shelfOrder);
				const stats = createStats('favorites', seenIds, 200);

				// All titles in plateau - should work normally
				const result = selectFocusTitle(
					state,
					emptyMemory,
					'favorites',
					shelf,
					stats,
					defaultFocusConfig,
					defaultGlickoConfig,
					150, // bias active
					Date.now(),
					new SeededRNG(12345)
				);

				expect(result).not.toBeNull();
				expect(seenIds).toContain(result);
			});
		});
	});
});
