/**
 * Band-Restricted Selector
 *
 * Selects pairs from within a specific band (e.g., top 25 or top 50) of a shelf.
 * Implements spec constraints:
 *   1. Never pick adjacent ranks (abs diff <= 2) unless pool exhausted
 *   2. Prefer high-RD items for focus selection
 *   3. Avoid recent pair repeats (use pair cooldown)
 *   4. Progressive fallback: relax adjacent → relax repeat → return null
 */

import createDebug from 'debug';
import type { EngineMemory, ShelfId, ShelfTitleStats, UserTitleState } from '$lib/types';
import type { GlickoConfig, ABOpponentConfig } from '../config';
import { getPairLastSeen } from '$lib/stores/memory';
import type { RandomGenerator } from '../rng';
import { DEFAULT_ENGINE_CONFIG } from '../config';

const debug = createDebug('shelf:selector:band');

const MIN_RANK_DISTANCE = 3; // abs diff must be > 2, so distance >= 3

interface BandCandidate {
	titleId: string;
	rank: number;
	rd: number;
	priority: number;
}

export interface BandSelectResult {
	focusId: string;
	opponentId: string;
}

/**
 * Get titles within the specified band that are marked as "seen".
 */
function getBandTitles(
	shelfOrder: string[],
	bandStart: number,
	bandEnd: number,
	userStates: UserTitleState[]
): Array<{ titleId: string; rank: number }> {
	const shelvedSet = new Set(
		userStates.filter((s) => s.state === 'shelved').map((s) => s.titleId)
	);

	const actualEnd = Math.min(bandEnd, shelfOrder.length);
	const bandTitles: Array<{ titleId: string; rank: number }> = [];

	for (let i = bandStart; i < actualEnd; i++) {
		const titleId = shelfOrder[i];
		if (shelvedSet.has(titleId)) {
			bandTitles.push({ titleId, rank: i });
		}
	}

	return bandTitles;
}

/**
 * Calculate priority for focus selection (higher RD = higher priority).
 */
function calculatePriority(
	titleId: string,
	shelfId: ShelfId,
	stats: ShelfTitleStats[],
	glickoConfig: GlickoConfig
): number {
	const titleStats = stats.find(
		(s) => s.shelfId === shelfId && s.titleId === titleId
	);
	const rd = titleStats?.rd ?? glickoConfig.initialRD;
	return rd / glickoConfig.initialRD; // normalized 0-1, higher = more uncertain
}

/**
 * Check if a pair is in cooldown.
 */
function isPairInCooldown(
	memory: EngineMemory,
	shelfId: ShelfId,
	idA: string,
	idB: string,
	now: number,
	cooldownMs: number
): boolean {
	const lastSeen = getPairLastSeen(memory, shelfId, idA, idB);
	if (lastSeen === null) return false;
	return now - lastSeen < cooldownMs;
}

/**
 * Find valid opponent candidates for a focus title within the band.
 */
function findOpponentCandidates(
	focusId: string,
	focusRank: number,
	bandTitles: Array<{ titleId: string; rank: number }>,
	memory: EngineMemory,
	shelfId: ShelfId,
	stats: ShelfTitleStats[],
	glickoConfig: GlickoConfig,
	now: number,
	enforceDistance: boolean,
	enforceCooldown: boolean,
	cooldownMs: number
): BandCandidate[] {
	const candidates: BandCandidate[] = [];

	for (const { titleId, rank } of bandTitles) {
		if (titleId === focusId) continue;

		// Check rank distance constraint
		if (enforceDistance && Math.abs(rank - focusRank) < MIN_RANK_DISTANCE) {
			continue;
		}

		// Check cooldown constraint
		if (enforceCooldown && isPairInCooldown(memory, shelfId, focusId, titleId, now, cooldownMs)) {
			continue;
		}

		const rd = stats.find((s) => s.shelfId === shelfId && s.titleId === titleId)?.rd ?? glickoConfig.initialRD;
		const priority = rd / glickoConfig.initialRD;

		candidates.push({ titleId, rank, rd, priority });
	}

	return candidates;
}

/**
 * Sample from candidates weighted by priority (RD).
 */
function sampleFromCandidates(
	candidates: BandCandidate[],
	rng: RandomGenerator
): BandCandidate {
	candidates.sort((a, b) => b.priority - a.priority);
	const topK = Math.min(3, candidates.length);
	const top = candidates.slice(0, topK);

	const totalPriority = top.reduce((sum, c) => sum + Math.max(0.01, c.priority), 0);
	let r = rng.next() * totalPriority;

	for (const c of top) {
		r -= Math.max(0.01, c.priority);
		if (r <= 0) return c;
	}

	return top[top.length - 1];
}

/**
 * Select a pair from within a band for A/B comparison.
 *
 * Returns null if no valid pair can be found (triggers fallback to regular session).
 */
export function selectBandPair(
	shelfOrder: string[],
	bandStart: number,
	bandEnd: number,
	shelfId: ShelfId,
	userStates: UserTitleState[],
	memory: EngineMemory,
	stats: ShelfTitleStats[],
	rng: RandomGenerator,
	opponentConfig: ABOpponentConfig = DEFAULT_ENGINE_CONFIG.ab.opponent,
	glickoConfig: GlickoConfig = DEFAULT_ENGINE_CONFIG.glicko
): BandSelectResult | null {
	const now = Date.now();
	const bandTitles = getBandTitles(shelfOrder, bandStart, bandEnd, userStates);

	debug(
		'selecting band pair: shelfId=%s, band=[%d,%d), seenInBand=%d',
		shelfId,
		bandStart,
		bandEnd,
		bandTitles.length
	);

	if (bandTitles.length < 2) {
		debug('band too small: need at least 2 seen titles');
		return null;
	}

	// Build focus candidates with priority (RD-based)
	const focusCandidates: BandCandidate[] = bandTitles.map(({ titleId, rank }) => {
		const priority = calculatePriority(titleId, shelfId, stats, glickoConfig);
		const rd = stats.find((s) => s.shelfId === shelfId && s.titleId === titleId)?.rd ?? glickoConfig.initialRD;
		return { titleId, rank, rd, priority };
	});

	// Sort by priority descending, sample from top
	focusCandidates.sort((a, b) => b.priority - a.priority);
	const focusPool = focusCandidates.slice(0, Math.min(5, focusCandidates.length));

	// Try each focus candidate in priority order
	for (const focusCandidate of focusPool) {
		const { titleId: focusId, rank: focusRank } = focusCandidate;

		// Tier 1: Enforce both distance and cooldown
		let opponents = findOpponentCandidates(
			focusId,
			focusRank,
			bandTitles,
			memory,
			shelfId,
			stats,
			glickoConfig,
			now,
			true, // enforce distance
			true, // enforce cooldown
			opponentConfig.pairCooldownMs
		);

		if (opponents.length > 0) {
			const opponent = sampleFromCandidates(opponents, rng);
			debug(
				'selected pair (tier 1): focus=%s (rank=%d), opponent=%s (rank=%d)',
				focusId,
				focusRank,
				opponent.titleId,
				opponent.rank
			);
			return { focusId, opponentId: opponent.titleId };
		}

		// Tier 2: Relax distance constraint, keep cooldown
		opponents = findOpponentCandidates(
			focusId,
			focusRank,
			bandTitles,
			memory,
			shelfId,
			stats,
			glickoConfig,
			now,
			false, // relax distance
			true, // enforce cooldown
			opponentConfig.pairCooldownMs
		);

		if (opponents.length > 0) {
			const opponent = sampleFromCandidates(opponents, rng);
			debug(
				'selected pair (tier 2, relaxed distance): focus=%s (rank=%d), opponent=%s (rank=%d)',
				focusId,
				focusRank,
				opponent.titleId,
				opponent.rank
			);
			return { focusId, opponentId: opponent.titleId };
		}

		// Tier 3: Relax both constraints
		opponents = findOpponentCandidates(
			focusId,
			focusRank,
			bandTitles,
			memory,
			shelfId,
			stats,
			glickoConfig,
			now,
			false, // relax distance
			false, // relax cooldown
			opponentConfig.pairCooldownMs
		);

		if (opponents.length > 0) {
			const opponent = sampleFromCandidates(opponents, rng);
			debug(
				'selected pair (tier 3, all relaxed): focus=%s (rank=%d), opponent=%s (rank=%d)',
				focusId,
				focusRank,
				opponent.titleId,
				opponent.rank
			);
			return { focusId, opponentId: opponent.titleId };
		}
	}

	// Exhausted: no valid pair found
	debug('exhausted: no valid pair found in band');
	return null;
}

/**
 * Count seen titles within a band for availability checking.
 */
export function countSeenInBand(
	shelfOrder: string[],
	bandStart: number,
	bandEnd: number,
	userStates: UserTitleState[]
): number {
	return getBandTitles(shelfOrder, bandStart, bandEnd, userStates).length;
}
