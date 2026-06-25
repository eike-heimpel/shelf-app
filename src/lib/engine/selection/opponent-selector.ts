/**
 * Opponent Selector
 *
 * Implements pair utility scoring for A/B opponent selection.
 * Uses progressive widening fallback when strict constraints fail.
 * Spec reference: Engine Spec v1.1, Section 5
 */

import createDebug from 'debug';
import type { EngineMemory, ShelfId, ShelfTitleStats, Shelf } from '$lib/types';
import type { ABOpponentConfig, GlickoConfig } from '../config';
import { isInTitleFatigue, getPairLastSeen } from '$lib/stores/memory';
import type { RandomGenerator } from '../rng';
import { getShelvedTitleIds, type EngineState } from '../types';

const debug = createDebug('shelf:selector:opponent');

interface OpponentCandidate {
	titleId: string;
	utility: number;
}

export interface OpponentSelectOptions {
	waiveFatigueFor?: string; // exempt this title from fatigue check (for placement mini-runs)
	excludeIds?: string[]; // additional IDs to exclude (e.g., already-used opponents)
	// Greatest pairing prior options (Spec §6)
	favoritesOrder?: string[]; // Favorites shelf ordering for neighborhood sampling
	greatestSessionCount?: number; // Number of Greatest sessions completed (for early vs later window)
	greatestPromptIndex?: number; // Current prompt index in session (for every-5th exploration)
	greatestBootBandMax?: number; // If set, constrain opponents to Favorites ranks 0..bandMax-1 (boot phase)
}

interface SearchConstraints {
	neighborWindow: number | null; // null = no window constraint
	ratingGapMax: number;
	checkFatigue: boolean;
	checkPairCooldown: boolean;
}

// Greatest pairing prior constants (Spec §6)
const GREATEST_EARLY_WINDOW = 25;
const GREATEST_NORMAL_WINDOW = 50;
const GREATEST_EXPANDED_WINDOW = 100;
const GREATEST_EXPLORATION_INTERVAL = 5; // every 5th prompt

/**
 * Filter candidates for Greatest shelf using Favorites neighborhood prior.
 * Returns candidate IDs that pass the neighborhood constraint.
 */
function filterByFavoritesNeighborhood(
	focusTitleId: string,
	candidateIds: string[],
	favoritesOrder: string[],
	windowSize: number,
	greatestSessionCount: number
): string[] {
	const focusRank = favoritesOrder.indexOf(focusTitleId);

	// If focus title not in Favorites, allow all candidates (new title not yet ranked)
	if (focusRank < 0) {
		return candidateIds;
	}

	const shelfSize = favoritesOrder.length;
	const isEarly = greatestSessionCount < 2;

	return candidateIds.filter(candId => {
		const candRank = favoritesOrder.indexOf(candId);

		// If candidate not in Favorites, allow it (new title)
		if (candRank < 0) {
			return true;
		}

		// "No extreme early" rule (Spec §6.3)
		// Block pairs where one is in top 10 and other is below rank 150 (or bottom quartile)
		if (isEarly) {
			const top10Boundary = Math.min(10, Math.floor(shelfSize * 0.1));
			const bottomBoundary = Math.max(150, Math.floor(shelfSize * 0.75));

			const focusInTop = focusRank < top10Boundary;
			const candInTop = candRank < top10Boundary;
			const focusInBottom = focusRank >= bottomBoundary;
			const candInBottom = candRank >= bottomBoundary;

			if ((focusInTop && candInBottom) || (candInTop && focusInBottom)) {
				return false;
			}
		}

		// Window constraint
		const rankDiff = Math.abs(focusRank - candRank);
		return rankDiff <= windowSize;
	});
}

/**
 * Search for candidates with given constraints.
 * Returns candidates with utility scores, or empty array if none found.
 */
function searchWithConstraints(
	focusTitleId: string,
	seenIds: string[],
	memory: EngineMemory,
	shelfId: ShelfId,
	shelfOrder: string[],
	stats: ShelfTitleStats[],
	opponentConfig: ABOpponentConfig,
	glickoConfig: GlickoConfig,
	now: number,
	constraints: SearchConstraints,
	excludeSet: Set<string>,
	waiveFatigueFor?: string
): OpponentCandidate[] {
	const focusStats = stats.find(
		(s) => s.shelfId === shelfId && s.titleId === focusTitleId
	);
	const focusRating = focusStats?.rating ?? glickoConfig.initialRating;
	const focusRD = focusStats?.rd ?? glickoConfig.initialRD;
	const focusRank = shelfOrder.indexOf(focusTitleId);

	const candidates: OpponentCandidate[] = [];

	for (const titleId of seenIds) {
		if (titleId === focusTitleId) continue;
		if (excludeSet.has(titleId)) continue;

		// Check fatigue (if enabled and not waived)
		if (constraints.checkFatigue) {
			if (titleId !== waiveFatigueFor && isInTitleFatigue(memory, shelfId, titleId)) {
				continue;
			}
		}

		// Check pair cooldown (if enabled)
		const pairLastSeen = getPairLastSeen(memory, shelfId, focusTitleId, titleId);
		if (constraints.checkPairCooldown && pairLastSeen !== null) {
			const msSinceLastSeen = now - pairLastSeen;
			if (msSinceLastSeen < opponentConfig.pairCooldownMs) continue;
		}

		// Get candidate stats
		const candStats = stats.find(
			(s) => s.shelfId === shelfId && s.titleId === titleId
		);
		const candRating = candStats?.rating ?? glickoConfig.initialRating;
		const candRD = candStats?.rd ?? glickoConfig.initialRD;

		// Check rating gap
		const ratingGap = Math.abs(focusRating - candRating);
		if (ratingGap > constraints.ratingGapMax) continue;

		// Check neighbor window (if set and both on shelf)
		if (constraints.neighborWindow !== null && focusRank >= 0) {
			const candRank = shelfOrder.indexOf(titleId);
			if (candRank >= 0) {
				const minRank = Math.max(0, focusRank - constraints.neighborWindow);
				const maxRank = focusRank + constraints.neighborWindow;
				if (candRank < minRank || candRank > maxRank) continue;
			}
		}

		// Calculate utility
		const closeness = 1 - ratingGap / constraints.ratingGapMax;
		const avgRD = (focusRD + candRD) / 2;
		const uncertainty = Math.min(1, avgRD / glickoConfig.initialRD);

		let repeatPenalty = 0;
		if (pairLastSeen !== null) {
			const hoursSince = (now - pairLastSeen) / (1000 * 60 * 60);
			repeatPenalty = Math.max(0, 1 - hoursSince / 24);
		}

		const utility =
			opponentConfig.closenessWeight * closeness +
			opponentConfig.uncertaintyWeight * uncertainty -
			opponentConfig.repeatPenaltyWeight * repeatPenalty;

		candidates.push({ titleId, utility });
	}

	return candidates;
}

/**
 * Get anchor positions from shelf order.
 * Returns title IDs at specified percentile positions.
 */
function getAnchorIds(
	shelfOrder: string[],
	seenIds: string[],
	positions: number[]
): string[] {
	if (shelfOrder.length === 0) return [];

	const seenSet = new Set(seenIds);
	const anchors: string[] = [];

	for (const pos of positions) {
		const idx = Math.floor(pos * (shelfOrder.length - 1));
		const titleId = shelfOrder[idx];
		if (titleId && seenSet.has(titleId) && !anchors.includes(titleId)) {
			anchors.push(titleId);
		}
	}

	return anchors;
}

/**
 * Sample from candidates weighted by utility.
 */
function sampleFromCandidates(
	candidates: OpponentCandidate[],
	rng: RandomGenerator
): string {
	candidates.sort((a, b) => b.utility - a.utility);

	const topK = Math.min(3, candidates.length);
	const top = candidates.slice(0, topK);
	const totalUtility = top.reduce((sum, c) => sum + Math.max(0.01, c.utility), 0);

	let r = rng.next() * totalUtility;
	for (const c of top) {
		r -= Math.max(0.01, c.utility);
		if (r <= 0) {
			return c.titleId;
		}
	}

	return top[top.length - 1].titleId;
}

/**
 * Select opponent from a specific pool of candidate IDs.
 * Uses the same tiered search logic as main selectOpponent.
 */
function selectOpponentFromPool(
	focusTitleId: string,
	candidatePool: string[],
	memory: EngineMemory,
	shelfId: ShelfId,
	shelfOrder: string[],
	stats: ShelfTitleStats[],
	opponentConfig: ABOpponentConfig,
	glickoConfig: GlickoConfig,
	now: number,
	rng: RandomGenerator,
	excludeSet: Set<string>,
	waiveFatigueFor?: string
): string | null {
	// Tier 1: Strict local search
	const tier1Constraints: SearchConstraints = {
		neighborWindow: opponentConfig.neighborWindow,
		ratingGapMax: opponentConfig.ratingGapMax,
		checkFatigue: true,
		checkPairCooldown: true,
	};

	let candidates = searchWithConstraints(
		focusTitleId,
		candidatePool,
		memory,
		shelfId,
		shelfOrder,
		stats,
		opponentConfig,
		glickoConfig,
		now,
		tier1Constraints,
		excludeSet,
		waiveFatigueFor
	);

	if (candidates.length > 0) {
		return sampleFromCandidates(candidates, rng);
	}

	// Tier 2: Progressive widening
	for (const tier of opponentConfig.wideningTiers) {
		const wideConstraints: SearchConstraints = {
			neighborWindow: opponentConfig.neighborWindow * tier.windowMultiplier,
			ratingGapMax: tier.ratingGapMax,
			checkFatigue: true,
			checkPairCooldown: true,
		};

		candidates = searchWithConstraints(
			focusTitleId,
			candidatePool,
			memory,
			shelfId,
			shelfOrder,
			stats,
			opponentConfig,
			glickoConfig,
			now,
			wideConstraints,
			excludeSet,
			waiveFatigueFor
		);

		if (candidates.length > 0) {
			return sampleFromCandidates(candidates, rng);
		}
	}

	// Tier 3: Anchor sampling (or all pool if no shelf order)
	const anchorIds = shelfOrder.length > 0
		? getAnchorIds(shelfOrder, candidatePool, opponentConfig.anchorTier.anchorPositions)
		: candidatePool;

	if (anchorIds.length > 0) {
		const anchorConstraints: SearchConstraints = {
			neighborWindow: null,
			ratingGapMax: opponentConfig.anchorTier.ratingGapMax,
			checkFatigue: false,
			checkPairCooldown: true,
		};

		candidates = searchWithConstraints(
			focusTitleId,
			anchorIds,
			memory,
			shelfId,
			shelfOrder,
			stats,
			opponentConfig,
			glickoConfig,
			now,
			anchorConstraints,
			excludeSet,
			waiveFatigueFor
		);

		if (candidates.length > 0) {
			return sampleFromCandidates(candidates, rng);
		}
	}

	return null;
}

/**
 * Select opponent for A/B comparison given a focus title.
 *
 * Uses progressive widening strategy:
 * 1. Strict local neighbors (±W ranks, rating gap, fatigue, cooldown)
 * 2. Widened search (±2W, ±3W with relaxed rating gap)
 * 3. Anchor sampling (mid-band + near-boundary titles)
 * 4. Exhausted (return null)
 */
export function selectOpponent(
	focusTitleId: string,
	state: EngineState,
	memory: EngineMemory,
	shelfId: ShelfId,
	shelf: Shelf | undefined,
	stats: ShelfTitleStats[],
	opponentConfig: ABOpponentConfig,
	glickoConfig: GlickoConfig,
	now: number,
	rng: RandomGenerator,
	options?: OpponentSelectOptions
): string | null {
	const shelvedIds = getShelvedTitleIds(state);
	const shelfOrder = shelf?.orderedTitleIds ?? [];
	const excludeSet = new Set(options?.excludeIds ?? []);

	debug('selecting opponent for focus=%s, shelfId=%s', focusTitleId, shelfId);

	// Greatest pairing prior (Spec §6): use Favorites neighborhood for Greatest shelf
	const useGreatestPrior = shelfId === 'greatest' && options?.favoritesOrder && options.favoritesOrder.length > 0;

	if (useGreatestPrior) {
		const favoritesOrder = options!.favoritesOrder!;
		const sessionCount = options?.greatestSessionCount ?? 0;
		const promptIndex = options?.greatestPromptIndex ?? 0;
		const bootBandMax = options?.greatestBootBandMax;

		// During boot phase, filter candidates to only those within the contender band
		let eligibleShelvedIds = shelvedIds;
		if (bootBandMax !== undefined) {
			const bandSet = new Set(favoritesOrder.slice(0, bootBandMax));
			eligibleShelvedIds = shelvedIds.filter((id: string) => bandSet.has(id));
			debug('greatest boot band constraint: bandMax=%d, eligible=%d', bootBandMax, eligibleShelvedIds.length);
		}

		// Determine window size
		const isExplorationPrompt = promptIndex > 0 && promptIndex % GREATEST_EXPLORATION_INTERVAL === 0;
		const baseWindow = sessionCount < 2 ? GREATEST_EARLY_WINDOW : GREATEST_NORMAL_WINDOW;

		debug(
			'greatest prior: sessionCount=%d, promptIndex=%d, isExploration=%s, baseWindow=%d',
			sessionCount, promptIndex, isExplorationPrompt, baseWindow
		);

		// Try window sizes in order: base → expanded → any (fallback ladder)
		const windowSizes = isExplorationPrompt
			? [GREATEST_EXPANDED_WINDOW, Infinity] // exploration: start at 100, then any
			: [baseWindow, GREATEST_EXPANDED_WINDOW, Infinity]; // normal: W → 100 → any

		for (const windowSize of windowSizes) {
			const filteredShelvedIds = windowSize === Infinity
				? eligibleShelvedIds // no window filtering for fallback (but band still applies)
				: filterByFavoritesNeighborhood(focusTitleId, eligibleShelvedIds, favoritesOrder, windowSize, sessionCount);

			debug('greatest window=%s: %d candidates from %d shelved', windowSize === Infinity ? 'any' : windowSize, filteredShelvedIds.length, shelvedIds.length);

			if (filteredShelvedIds.length === 0) continue;

			// Use existing search logic with filtered candidates
			const result = selectOpponentFromPool(
				focusTitleId,
				filteredShelvedIds,
				memory,
				shelfId,
				shelfOrder,
				stats,
				opponentConfig,
				glickoConfig,
				now,
				rng,
				excludeSet,
				options?.waiveFatigueFor
			);

			if (result) {
				debug('greatest selected opponent=%s (window=%s)', result, windowSize === Infinity ? 'any' : windowSize);
				return result;
			}
		}

		debug('greatest exhausted: no opponent found');
		return null;
	}

	// Tier 1: Strict local search
	const tier1Constraints: SearchConstraints = {
		neighborWindow: opponentConfig.neighborWindow,
		ratingGapMax: opponentConfig.ratingGapMax,
		checkFatigue: true,
		checkPairCooldown: true,
	};

	let candidates = searchWithConstraints(
		focusTitleId,
		shelvedIds,
		memory,
		shelfId,
		shelfOrder,
		stats,
		opponentConfig,
		glickoConfig,
		now,
		tier1Constraints,
		excludeSet,
		options?.waiveFatigueFor
	);

	debug('tier 1 (strict): %d candidates', candidates.length);

	if (candidates.length > 0) {
		const selected = sampleFromCandidates(candidates, rng);
		const selectedCandidate = candidates.find(c => c.titleId === selected);
		debug('selected opponent=%s (tier 1, utility=%.3f)', selected, selectedCandidate?.utility ?? 0);
		return selected;
	}

	// Tier 2: Progressive widening
	for (const tier of opponentConfig.wideningTiers) {
		const wideConstraints: SearchConstraints = {
			neighborWindow: opponentConfig.neighborWindow * tier.windowMultiplier,
			ratingGapMax: tier.ratingGapMax,
			checkFatigue: true,
			checkPairCooldown: true,
		};

		candidates = searchWithConstraints(
			focusTitleId,
			shelvedIds,
			memory,
			shelfId,
			shelfOrder,
			stats,
			opponentConfig,
			glickoConfig,
			now,
			wideConstraints,
			excludeSet,
			options?.waiveFatigueFor
		);

		debug(
			'tier 2 (widening x%d): %d candidates',
			tier.windowMultiplier,
			candidates.length
		);

		if (candidates.length > 0) {
			const selected = sampleFromCandidates(candidates, rng);
			const selectedCandidate = candidates.find(c => c.titleId === selected);
			debug('selected opponent=%s (tier 2, utility=%.3f)', selected, selectedCandidate?.utility ?? 0);
			return selected;
		}
	}

	// Tier 3: Anchor sampling (or all shelved if no shelf order)
	const anchorIds = shelfOrder.length > 0
		? getAnchorIds(shelfOrder, shelvedIds, opponentConfig.anchorTier.anchorPositions)
		: shelvedIds; // fallback to all shelved when no shelf order exists

	if (anchorIds.length > 0) {
		const anchorConstraints: SearchConstraints = {
			neighborWindow: null, // no window constraint for anchors
			ratingGapMax: opponentConfig.anchorTier.ratingGapMax,
			checkFatigue: false, // anchors can repeat more
			checkPairCooldown: true, // still enforce pair cooldown
		};

		candidates = searchWithConstraints(
			focusTitleId,
			anchorIds,
			memory,
			shelfId,
			shelfOrder,
			stats,
			opponentConfig,
			glickoConfig,
			now,
			anchorConstraints,
			excludeSet,
			options?.waiveFatigueFor
		);

		debug('tier 3 (anchors): %d anchor positions, %d candidates', anchorIds.length, candidates.length);

		if (candidates.length > 0) {
			const selected = sampleFromCandidates(candidates, rng);
			const selectedCandidate = candidates.find(c => c.titleId === selected);
			debug('selected opponent=%s (tier 3, utility=%.3f)', selected, selectedCandidate?.utility ?? 0);
			return selected;
		}
	}

	// Tier 4: Exhausted
	debug('exhausted: no opponent found for focus=%s', focusTitleId);
	return null;
}
