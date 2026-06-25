/**
 * Greatest Shelf Bootstrap Selection
 *
 * Handles Greatest shelf bootstrapping with contender band logic.
 * During boot phase (<30 comparisons):
 *   - Candidates come from Favorites top 25 (expands to 50 after boot)
 *   - Focus selection uses rank-weighted sampling: weight(r) = 1/sqrt(r)
 *   - 10% of comparisons inject a "challenger" from outside the band
 *
 * After boot phase, Greatest uses the same selection logic as Favorites.
 */

import createDebug from 'debug';
import type { RandomGenerator } from '../rng';
import type { GreatestBootstrapConfig } from '../config';
import { DEFAULT_ENGINE_CONFIG } from '../config';

const debug = createDebug('shelf:selector:greatest-boot');

/**
 * Check if Greatest is still in boot phase.
 */
export function isGreatestBootPhase(
	comparisonsCount: number,
	config: GreatestBootstrapConfig = DEFAULT_ENGINE_CONFIG.greatestBootstrap
): boolean {
	return comparisonsCount < config.bootThreshold;
}

/**
 * Get the current contender band maximum rank.
 * During boot: earlyBandMax (25)
 * After boot: postBootBandMax (50)
 */
export function getContenderBandMax(
	comparisonsCount: number,
	config: GreatestBootstrapConfig = DEFAULT_ENGINE_CONFIG.greatestBootstrap
): number {
	return isGreatestBootPhase(comparisonsCount, config)
		? config.earlyBandMax
		: config.postBootBandMax;
}

/**
 * Compute rank weight for within-band sampling.
 * weight(r) = 1/sqrt(r) for r >= 1
 * This biases toward top ranks but keeps mid/edge visible.
 */
export function computeRankWeight(rank: number): number {
	// rank is 0-indexed from Favorites order, so add 1 for the formula
	const r = rank + 1;
	return 1 / Math.sqrt(r);
}

/**
 * Compute challenger weight for outside-band sampling.
 * weight = 1/(1+(r-bandMax)) with a floor to keep distant titles viable.
 */
export function computeChallengerWeight(
	rank: number,
	bandMax: number,
	config: GreatestBootstrapConfig = DEFAULT_ENGINE_CONFIG.greatestBootstrap
): number {
	const distance = rank - bandMax;
	const weight = 1 / (1 + distance);
	return Math.max(weight, config.challengerWeightFloor);
}

/**
 * Sample from weighted candidates using inverse transform sampling.
 */
function sampleWeighted<T>(
	items: T[],
	weights: number[],
	rng: RandomGenerator
): T | null {
	if (items.length === 0) return null;
	if (items.length !== weights.length) {
		throw new Error('Items and weights must have same length');
	}

	const totalWeight = weights.reduce((sum, w) => sum + w, 0);
	if (totalWeight <= 0) return null;

	let r = rng.next() * totalWeight;
	for (let i = 0; i < items.length; i++) {
		r -= weights[i];
		if (r <= 0) return items[i];
	}

	return items[items.length - 1];
}

/**
 * Select focus title from within the contender band using rank-weighted sampling.
 *
 * @param favoritesOrder - Ordered title IDs from Favorites shelf (index = rank)
 * @param bandMax - Maximum rank in the contender band (exclusive, 0-indexed)
 * @param eligible - Set of title IDs that are eligible (seen, not fatigued)
 * @param rng - Random generator
 * @returns Selected title ID or null if no eligible titles in band
 */
export function selectGreatestBootFocus(
	favoritesOrder: string[],
	bandMax: number,
	eligible: Set<string>,
	rng: RandomGenerator
): string | null {
	// Get eligible titles within band
	const candidates: string[] = [];
	const weights: number[] = [];

	for (let rank = 0; rank < Math.min(bandMax, favoritesOrder.length); rank++) {
		const titleId = favoritesOrder[rank];
		if (eligible.has(titleId)) {
			candidates.push(titleId);
			weights.push(computeRankWeight(rank));
		}
	}

	debug('selectGreatestBootFocus: bandMax=%d, eligible=%d', bandMax, candidates.length);

	if (candidates.length === 0) return null;

	const selected = sampleWeighted(candidates, weights, rng);
	debug('selected focus: %s', selected);
	return selected;
}

/**
 * Select a challenger title from outside the contender band.
 * Uses decay weighting: closer to band edge = higher probability.
 *
 * @param favoritesOrder - Ordered title IDs from Favorites shelf
 * @param bandMax - Maximum rank in the contender band (challengers start at bandMax)
 * @param eligible - Set of title IDs that are eligible (seen, not fatigued)
 * @param rng - Random generator
 * @param config - Bootstrap configuration
 * @returns Selected challenger ID or null if no eligible challengers
 */
export function selectChallenger(
	favoritesOrder: string[],
	bandMax: number,
	eligible: Set<string>,
	rng: RandomGenerator,
	config: GreatestBootstrapConfig = DEFAULT_ENGINE_CONFIG.greatestBootstrap
): string | null {
	// Get eligible titles outside band (rank >= bandMax)
	const candidates: string[] = [];
	const weights: number[] = [];

	for (let rank = bandMax; rank < favoritesOrder.length; rank++) {
		const titleId = favoritesOrder[rank];
		if (eligible.has(titleId)) {
			candidates.push(titleId);
			weights.push(computeChallengerWeight(rank, bandMax, config));
		}
	}

	debug('selectChallenger: bandMax=%d, eligible challengers=%d', bandMax, candidates.length);

	if (candidates.length === 0) return null;

	const selected = sampleWeighted(candidates, weights, rng);
	debug('selected challenger: %s', selected);
	return selected;
}

/**
 * Select an in-band opponent for a challenger match.
 * Biases toward middle/bottom of band (ranks 10-bandMax) to avoid
 * always pairing challenger vs #1.
 *
 * Uses uniform sampling from the lower portion of the band.
 *
 * @param favoritesOrder - Ordered title IDs from Favorites shelf
 * @param bandMax - Maximum rank in the contender band
 * @param eligible - Set of title IDs that are eligible
 * @param excludeId - Title ID to exclude (the challenger)
 * @param rng - Random generator
 * @returns Selected opponent ID or null
 */
export function selectChallengerOpponent(
	favoritesOrder: string[],
	bandMax: number,
	eligible: Set<string>,
	excludeId: string | null,
	rng: RandomGenerator
): string | null {
	// Sample from ranks ~10 to bandMax (middle/bottom of band)
	// If band is small, start from rank 0
	const startRank = Math.min(10, Math.floor(bandMax / 2));
	const candidates: string[] = [];

	for (let rank = startRank; rank < Math.min(bandMax, favoritesOrder.length); rank++) {
		const titleId = favoritesOrder[rank];
		if (titleId !== excludeId && eligible.has(titleId)) {
			candidates.push(titleId);
		}
	}

	debug('selectChallengerOpponent: range=[%d,%d), eligible=%d', startRank, bandMax, candidates.length);

	// Fallback: if no candidates in middle/bottom, try full band
	if (candidates.length === 0) {
		for (let rank = 0; rank < Math.min(bandMax, favoritesOrder.length); rank++) {
			const titleId = favoritesOrder[rank];
			if (titleId !== excludeId && eligible.has(titleId)) {
				candidates.push(titleId);
			}
		}
		debug('fallback to full band: eligible=%d', candidates.length);
	}

	if (candidates.length === 0) return null;

	// Uniform sampling
	return rng.pick(candidates) ?? null;
}

/**
 * Check if a challenger should be injected for this comparison.
 */
export function shouldInjectChallenger(
	rng: RandomGenerator,
	config: GreatestBootstrapConfig = DEFAULT_ENGINE_CONFIG.greatestBootstrap
): boolean {
	return rng.next() < config.challengerRate;
}
