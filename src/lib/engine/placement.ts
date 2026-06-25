/**
 * Placement Engine
 *
 * Focused comparison generation for placement mini-runs.
 * A lightweight utility flow (3-5 comparisons) to place or refine a single title.
 */

import type { ShelfId, ShelfTitleStats, Shelf } from '$lib/types';
import type { EngineState, ABPrompt, ABResult, StateDelta } from './types';
import type { GlickoConfig, ABOpponentConfig } from './config';
import { DEFAULT_ENGINE_CONFIG } from './config';
import { selectOpponent } from './selection/opponent-selector';
import { getOrCreateStats, updateRatings } from './glicko';
import { emptyDelta, getShelvedTitleIds } from './types';
import type { RandomGenerator } from './rng';

const DEFAULT_SHELF_ID: ShelfId = 'favorites';

export interface PlacementContext {
	focusTitleId: string;
	shelfId: ShelfId;
	targetCount: number; // 3 (low RD) or 5 (high RD)
	completedCount: number;
	opponentHistory: string[]; // track opponents used to avoid repeats
}

export interface PlacementConfig {
	baseCount: number; // default comparisons (3)
	extendedCount: number; // extended if high RD (5)
	rdThreshold: number; // RD below which we consider "placed" (below initial * 0.7)
}

const DEFAULT_PLACEMENT_CONFIG: PlacementConfig = {
	baseCount: 3,
	extendedCount: 5,
	rdThreshold: 245, // 350 * 0.7 = 245
};

/**
 * Create placement context for a title.
 * Determines target count based on title's current RD.
 */
export function createPlacementContext(
	focusTitleId: string,
	shelfId: ShelfId,
	stats: ShelfTitleStats[],
	glickoConfig: GlickoConfig = DEFAULT_ENGINE_CONFIG.glicko,
	placementConfig: PlacementConfig = DEFAULT_PLACEMENT_CONFIG
): PlacementContext {
	const focusStats = stats.find(
		(s) => s.shelfId === shelfId && s.titleId === focusTitleId
	);
	const rd = focusStats?.rd ?? glickoConfig.initialRD;

	// High RD = new/uncertain, needs more comparisons
	const targetCount =
		rd > placementConfig.rdThreshold
			? placementConfig.extendedCount
			: placementConfig.baseCount;

	return {
		focusTitleId,
		shelfId,
		targetCount,
		completedCount: 0,
		opponentHistory: [],
	};
}

/**
 * Check if placement should extend from base to extended count.
 * Called after baseCount comparisons to see if more are needed.
 */
export function shouldExtend(
	context: PlacementContext,
	focusStats: ShelfTitleStats | undefined,
	glickoConfig: GlickoConfig = DEFAULT_ENGINE_CONFIG.glicko,
	placementConfig: PlacementConfig = DEFAULT_PLACEMENT_CONFIG
): boolean {
	// Only consider extending after base count
	if (context.completedCount < placementConfig.baseCount) return false;
	// Already at extended count
	if (context.targetCount >= placementConfig.extendedCount) return false;

	const rd = focusStats?.rd ?? glickoConfig.initialRD;
	return rd > placementConfig.rdThreshold;
}

/**
 * Check if placement is complete.
 */
export function isPlacementComplete(context: PlacementContext): boolean {
	return context.completedCount >= context.targetCount;
}

/**
 * Generate focused comparison for placement.
 * Focus title is always one side; opponent selected via utility scoring.
 *
 * Key differences from regular A/B:
 * - Focus title is fixed (not selected via P_pick)
 * - Title fatigue waived for focus title
 * - Opponents from history are deprioritized
 */
export function generateFocusedComparison(
	state: EngineState,
	context: PlacementContext,
	opponentConfig: ABOpponentConfig = DEFAULT_ENGINE_CONFIG.ab.opponent,
	glickoConfig: GlickoConfig = DEFAULT_ENGINE_CONFIG.glicko,
	rng: RandomGenerator
): ABPrompt | null {
	if (isPlacementComplete(context)) return null;

	const shelvedIds = getShelvedTitleIds(state);
	if (shelvedIds.length < 2) return null;
	if (!shelvedIds.includes(context.focusTitleId)) return null;

	const shelf = state.shelves.find((s) => s.id === context.shelfId);
	const now = Date.now();

	// Select opponent using existing utility scoring
	// Pass waiveFatigueFor to exempt focus title from fatigue check
	const opponentId = selectOpponent(
		context.focusTitleId,
		state,
		state.memory,
		context.shelfId,
		shelf,
		state.ratings,
		opponentConfig,
		glickoConfig,
		now,
		rng,
		{ waiveFatigueFor: context.focusTitleId, excludeIds: context.opponentHistory }
	);

	if (!opponentId) {
		// Fallback: pick random shelved title (excluding focus and history)
		const candidates = shelvedIds.filter(
			(id: string) => id !== context.focusTitleId && !context.opponentHistory.includes(id)
		);
		if (candidates.length === 0) {
			// Last resort: allow repeats from history
			const anyCandidate = shelvedIds.filter((id: string) => id !== context.focusTitleId);
			if (anyCandidate.length === 0) return null;
			const fallbackId = rng.pick(anyCandidate);
			if (!fallbackId) return null;
			return createPrompt(context.focusTitleId, fallbackId, context.shelfId, rng);
		}
		const fallbackId = rng.pick(candidates);
		if (!fallbackId) return null;
		return createPrompt(context.focusTitleId, fallbackId, context.shelfId, rng);
	}

	return createPrompt(context.focusTitleId, opponentId, context.shelfId, rng);
}

/**
 * Create prompt with randomized left/right presentation.
 */
function createPrompt(
	focusId: string,
	opponentId: string,
	shelfId: ShelfId,
	rng: RandomGenerator
): ABPrompt {
	const [leftId, rightId] =
		rng.next() < 0.5 ? [focusId, opponentId] : [opponentId, focusId];
	return { kind: 'compare', leftId, rightId, shelfId };
}

/**
 * Apply placement result.
 * Updates ratings, shelf order, and context state.
 * Returns StateDelta for store application.
 */
export function applyPlacementResult(
	state: EngineState,
	context: PlacementContext,
	prompt: ABPrompt,
	result: ABResult,
	glickoConfig: GlickoConfig = DEFAULT_ENGINE_CONFIG.glicko
): { delta: StateDelta; updatedContext: PlacementContext } {
	const delta = emptyDelta();
	const now = Date.now();

	// Get or create stats for both titles
	const { stats: winnerStats } = getOrCreateStats(
		state.ratings,
		result.shelfId,
		result.winnerId,
		glickoConfig
	);
	const { stats: loserStats } = getOrCreateStats(
		state.ratings,
		result.shelfId,
		result.loserId,
		glickoConfig
	);

	// Update Glicko ratings
	const { winner: newWinner, loser: newLoser } = updateRatings(
		winnerStats,
		loserStats,
		glickoConfig,
		now
	);

	delta.ratingChanges = [newWinner, newLoser];

	// Memory updates (pair seen, title fatigue for opponent only)
	const opponentId =
		result.winnerId === context.focusTitleId ? result.loserId : result.winnerId;
	delta.memoryChanges = {
		pairSeen: { shelfId: result.shelfId, idA: result.winnerId, idB: result.loserId },
		titleFatigue: [{ shelfId: result.shelfId, titleId: opponentId }],
	};

	// Build rating map, merging current state with new changes
	const ratingMap = new Map<string, number>();
	for (const stats of state.ratings) {
		if (stats.shelfId === result.shelfId) {
			ratingMap.set(stats.titleId, stats.rating);
		}
	}
	for (const changed of delta.ratingChanges) {
		ratingMap.set(changed.titleId, changed.rating);
	}

	// Get current order, ensuring winner and loser are included
	const shelf = state.shelves.find((s) => s.id === result.shelfId);
	const orderSet = new Set(shelf?.orderedTitleIds ?? []);
	orderSet.add(result.winnerId);
	orderSet.add(result.loserId);

	// Sort by rating descending
	const initialRating = glickoConfig.initialRating;
	const newOrder = [...orderSet].sort((a, b) => {
		const ratingA = ratingMap.get(a) ?? initialRating;
		const ratingB = ratingMap.get(b) ?? initialRating;
		return ratingB - ratingA;
	});

	delta.shelfChanges.push({
		shelfId: result.shelfId,
		orderedTitleIds: newOrder,
	});

	// Update context
	const updatedContext: PlacementContext = {
		...context,
		completedCount: context.completedCount + 1,
		opponentHistory: [...context.opponentHistory, opponentId],
	};

	return { delta, updatedContext };
}

/**
 * Get focus title's current stats for extension check.
 */
export function getFocusStats(
	state: EngineState,
	context: PlacementContext
): ShelfTitleStats | undefined {
	return state.ratings.find(
		(s) => s.shelfId === context.shelfId && s.titleId === context.focusTitleId
	);
}
