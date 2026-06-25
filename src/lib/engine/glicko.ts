/**
 * Glicko-lite Rating System
 *
 * Simplified Glicko-style rating updates for pairwise comparisons.
 * Spec reference: Engine Spec v1.1, Section 6
 */

import createDebug from 'debug';
import type { ShelfTitleStats, ShelfId } from '$lib/types';
import type { GlickoConfig } from './config';

const debug = createDebug('shelf:glicko');

/**
 * Calculate expected score for title A vs title B.
 * E_A = 1 / (1 + 10^((R_B - R_A) / D))
 */
export function expectedScore(
	ratingA: number,
	ratingB: number,
	scale: number
): number {
	return 1 / (1 + Math.pow(10, (ratingB - ratingA) / scale));
}

/**
 * Calculate K factor adjusted by RD (rating deviation).
 * K_A = K_base * (RD_A / RD0)
 * Higher RD = more movement per match.
 */
export function kFactor(rd: number, config: GlickoConfig): number {
	return config.kBase * (rd / config.initialRD);
}

/**
 * Update ratings after a match.
 * Returns updated stats for both winner and loser.
 */
export function updateRatings(
	winner: ShelfTitleStats,
	loser: ShelfTitleStats,
	config: GlickoConfig,
	timestamp: number
): { winner: ShelfTitleStats; loser: ShelfTitleStats } {
	debug(
		'updateRatings: winner=%s (rating=%d, rd=%d), loser=%s (rating=%d, rd=%d)',
		winner.titleId,
		winner.rating,
		winner.rd,
		loser.titleId,
		loser.rating,
		loser.rd
	);

	const eWinner = expectedScore(winner.rating, loser.rating, config.ratingScale);
	const eLoser = 1 - eWinner;

	debug('expected scores: winner=%.3f, loser=%.3f', eWinner, eLoser);

	const kWinner = kFactor(winner.rd, config);
	const kLoser = kFactor(loser.rd, config);

	debug('k factors: winner=%.2f, loser=%.2f', kWinner, kLoser);

	// S = 1 for winner, S = 0 for loser
	const newWinnerRating = winner.rating + kWinner * (1 - eWinner);
	const newLoserRating = loser.rating + kLoser * (0 - eLoser);

	// RD shrinks with each match (confidence increases)
	// Informative matches (close to 50/50) shrink RD more than blowouts
	const info = 1 - 2 * Math.abs(eWinner - 0.5);
	const shrinkFactor = config.rdShrink - config.rdShrinkAlpha * info;
	const newWinnerRD = Math.max(config.rdMin, winner.rd * shrinkFactor);
	const newLoserRD = Math.max(config.rdMin, loser.rd * shrinkFactor);

	debug('informativeness: %.3f, shrinkFactor=%.3f', info, shrinkFactor);
	debug(
		'new ratings: winner=%d (rd=%d), loser=%d (rd=%d)',
		Math.round(newWinnerRating),
		Math.round(newWinnerRD),
		Math.round(newLoserRating),
		Math.round(newLoserRD)
	);

	return {
		winner: {
			...winner,
			rating: newWinnerRating,
			rd: newWinnerRD,
			matchesPlayed: winner.matchesPlayed + 1,
			lastComparedAt: timestamp,
		},
		loser: {
			...loser,
			rating: newLoserRating,
			rd: newLoserRD,
			matchesPlayed: loser.matchesPlayed + 1,
			lastComparedAt: timestamp,
		},
	};
}

/**
 * Create initial stats for a title on a shelf (lazy activation).
 */
export function createInitialStats(
	shelfId: ShelfId,
	titleId: string,
	config: GlickoConfig
): ShelfTitleStats {
	return {
		shelfId,
		titleId,
		rating: config.initialRating,
		rd: config.initialRD,
		matchesPlayed: 0,
		lastComparedAt: null,
	};
}

/**
 * Get stats for a title, creating if needed.
 */
export function getOrCreateStats(
	stats: ShelfTitleStats[],
	shelfId: ShelfId,
	titleId: string,
	config: GlickoConfig
): { stats: ShelfTitleStats; isNew: boolean } {
	const existing = stats.find(
		(s) => s.shelfId === shelfId && s.titleId === titleId
	);
	if (existing) {
		return { stats: existing, isNew: false };
	}
	return {
		stats: createInitialStats(shelfId, titleId, config),
		isNew: true,
	};
}

/**
 * Update a single stats entry in array (immutable).
 */
export function updateStatsInArray(
	stats: ShelfTitleStats[],
	updated: ShelfTitleStats
): ShelfTitleStats[] {
	const idx = stats.findIndex(
		(s) => s.shelfId === updated.shelfId && s.titleId === updated.titleId
	);
	if (idx >= 0) {
		const newStats = [...stats];
		newStats[idx] = updated;
		return newStats;
	}
	return [...stats, updated];
}
