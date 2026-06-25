/**
 * Focus Selector
 *
 * Implements P_pick distribution for A/B focus title selection.
 * Spec reference: Engine Spec v1.1, Section 3.2
 */

import createDebug from 'debug';
import type { EngineMemory, Shelf, ShelfId, ShelfTitleStats } from '$lib/types';
import type { ABFocusConfig, GlickoConfig } from '../config';
import { isInTitleFatigue } from '$lib/stores/memory';
import type { RandomGenerator } from '../rng';
import { getShelvedTitleIds, type EngineState } from '../types';

const debug = createDebug('shelf:selector:focus');

interface FocusCandidate {
	titleId: string;
	priority: number;
}

/**
 * Normalize RD to 0-1 scale (higher RD = higher uncertainty = higher priority).
 */
function normalizeRD(rd: number, config: GlickoConfig): number {
	return Math.min(1, rd / config.initialRD);
}

/**
 * Recency score (0-1, higher = not recently compared = higher priority).
 * Null lastComparedAt = max priority (never compared before).
 */
function recencyScore(lastComparedAt: number | null, now: number): number {
	if (lastComparedAt === null) return 1; // never compared = highest priority
	const hoursSince = (now - lastComparedAt) / (1000 * 60 * 60);
	// 0 at just compared, approaches 1 at 24+ hours
	return Math.min(1, hoursSince / 24);
}

/**
 * Calculate rank-based bias factor.
 * Plateau for top K ranks (factor = 1), exponential decay after.
 * Returns 1.0 if rank is unknown (title not on shelf).
 */
function calculateRankFactor(
	rank: number,
	plateauK: number,
	halfLife: number
): number {
	if (rank < 0) return 1.0; // not on shelf, no penalty
	if (rank < plateauK) return 1.0; // in plateau
	return Math.exp(-(rank - plateauK) / halfLife);
}

/**
 * Select focus title for A/B comparison using P_pick distribution.
 *
 * priority = a*U(RD)*rankFactor + b*R(recency) - c*C(cooldown) - d*F(fatigue)
 * where fatigue is binary (excluded), so effectively:
 * priority = a*U(RD)*rankFactor + b*R(recency)
 *
 * Top bias (when active): multiplicative rankFactor on uncertainty term.
 * Plateau for top K ranks, exponential decay after.
 * Only active when avgRD < threshold (shelf has stabilized).
 */
export function selectFocusTitle(
	state: EngineState,
	memory: EngineMemory,
	shelfId: ShelfId,
	shelf: Shelf | undefined,
	stats: ShelfTitleStats[],
	focusConfig: ABFocusConfig,
	glickoConfig: GlickoConfig,
	avgRD: number,
	now: number,
	rng: RandomGenerator
): string | null {
	const shelvedIds = getShelvedTitleIds(state);

	// Filter: shelved AND not in title fatigue
	const eligible = shelvedIds.filter((id: string) => !isInTitleFatigue(memory, shelfId, id));

	// Determine if top bias should be active
	const shelfOrder = shelf?.orderedTitleIds ?? [];
	const biasEligible = avgRD < focusConfig.topBiasRDThreshold && shelfOrder.length > 0;
	const maintenancePick = rng.next() < focusConfig.topBiasMaintenanceProb;
	const applyTopBias = biasEligible && !maintenancePick;

	debug(
		'selecting focus: shelved=%d, eligible=%d (after fatigue), topBias=%s (avgRD=%.1f, maintenance=%s)',
		shelvedIds.length,
		eligible.length,
		applyTopBias,
		avgRD,
		maintenancePick
	);

	if (eligible.length < 2) {
		return null; // need at least 2 for A/B
	}

	// Calculate priority for each
	const candidates: FocusCandidate[] = eligible.map((titleId: string) => {
		const titleStats = stats.find(
			(s) => s.shelfId === shelfId && s.titleId === titleId
		);

		// Use defaults if no stats yet
		const rd = titleStats?.rd ?? glickoConfig.initialRD;
		const lastCompared = titleStats?.lastComparedAt ?? null;

		const u = normalizeRD(rd, glickoConfig);
		const r = recencyScore(lastCompared, now);

		// Apply rank factor to uncertainty term when top bias is active
		let rankFactor = 1.0;
		if (applyTopBias) {
			const rank = shelfOrder.indexOf(titleId);
			rankFactor = calculateRankFactor(
				rank,
				focusConfig.topBiasPlateauK,
				focusConfig.topBiasHalfLife
			);
		}

		// priority = a*U*rankFactor + b*R (fatigue already filtered out)
		const priority = focusConfig.rdWeight * u * rankFactor + focusConfig.recencyWeight * r;

		return { titleId, priority };
	});

	// Sort by priority descending
	candidates.sort((a, b) => b.priority - a.priority);

	if (candidates.length > 0) {
		const topCandidate = candidates[0];
		const topStats = stats.find(
			(s) => s.shelfId === shelfId && s.titleId === topCandidate.titleId
		);
		const rd = topStats?.rd ?? glickoConfig.initialRD;
		const u = normalizeRD(rd, glickoConfig);
		const r = recencyScore(topStats?.lastComparedAt ?? null, now);
		debug(
			'top candidate: titleId=%s, priority=%.3f (rd=%.1f, u=%.3f, r=%.3f)',
			topCandidate.titleId,
			topCandidate.priority,
			rd,
			u,
			r
		);
	}

	// Sample proportionally from top candidates
	const topK = Math.min(5, candidates.length);
	const top = candidates.slice(0, topK);
	const totalPriority = top.reduce((sum, c) => sum + c.priority, 0);

	if (totalPriority === 0) {
		const selected = rng.pick(top)!.titleId;
		debug('selected from top-%d: titleId=%s (uniform from zero-priority)', topK, selected);
		return selected;
	}

	let r = rng.next() * totalPriority;
	for (const c of top) {
		r -= c.priority;
		if (r <= 0) {
			debug('selected from top-%d: titleId=%s (priority=%.3f)', topK, c.titleId, c.priority);
			return c.titleId;
		}
	}

	const fallback = top[top.length - 1];
	debug('selected from top-%d: titleId=%s (fallback, priority=%.3f)', topK, fallback.titleId, fallback.priority);
	return fallback.titleId;
}
