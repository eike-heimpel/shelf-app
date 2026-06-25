/**
 * A/B Block
 *
 * Choose between two seen titles — "which belongs higher on your shelf?"
 * Updates shelf ordering and Glicko ratings. Only includes confirmed-seen titles (Hard Rule #1).
 */

import createDebug from 'debug';
import type { EngineState, BlockConfig, ABPrompt, ABResult, StateDelta } from '../types';
import type { RandomGenerator } from '../rng';
import { emptyDelta, getShelvedTitleIds } from '../types';
import { getPairLastSeen } from '../../stores/memory';
import { selectFocusTitle, selectOpponent, selectBandPair } from '../selection';
import {
	isGreatestBootPhase,
	getContenderBandMax,
	selectGreatestBootFocus,
	selectChallenger,
	selectChallengerOpponent,
	shouldInjectChallenger
} from '../selection/greatest-bootstrap';
import { updateRatings, getOrCreateStats } from '../glicko';
import { DEFAULT_ENGINE_CONFIG } from '../config';
import { computeAvgRD } from '../session-selector';
import { computeAbWinnerDelta } from '../features';

const debug = createDebug('shelf:block:ab');
const DEFAULT_SHELF_ID = 'favorites';

/**
 * Generate an A/B prompt.
 * Uses P_pick for focus selection and pair utility for opponent selection.
 *
 * Hard Rule #1: Only confirmed-seen titles are included.
 *
 * @returns ABPrompt or null if not enough seen titles
 */
export function generate(state: EngineState, config: BlockConfig | undefined, rng: RandomGenerator, promptIndex?: number): ABPrompt | null {
	const shelfId = config?.targetShelfId ?? DEFAULT_SHELF_ID;
	const shelf = state.shelves.find((s) => s.id === shelfId);
	const now = Date.now();

	debug('generating A/B prompt: shelfId=%s, promptIndex=%d', shelfId, promptIndex ?? 0);

	// Band-restricted mode: use specialized pair selection within band
	if (config?.bandRestricted && shelf) {
		const { bandStart, bandEnd } = config.bandRestricted;
		debug('band-restricted mode: band=[%d,%d)', bandStart, bandEnd);

		const result = selectBandPair(
			shelf.orderedTitleIds,
			bandStart,
			bandEnd,
			shelfId,
			state.userStates,
			state.memory,
			state.ratings,
			rng
		);

		if (!result) {
			debug('band-restricted: no valid pair found, signaling exhaustion');
			return null;
		}

		// Randomize left/right presentation
		const [leftId, rightId] =
			rng.next() < 0.5 ? [result.focusId, result.opponentId] : [result.opponentId, result.focusId];

		debug('band-restricted prompt: focus=%s, opponent=%s (left=%s, right=%s)',
			result.focusId, result.opponentId, leftId, rightId);
		return { kind: 'compare', leftId, rightId, shelfId };
	}

	// Get Favorites order for Greatest pairing prior (Spec §6)
	const favoritesShelf = state.shelves.find((s) => s.id === 'favorites');
	const favoritesOrder = favoritesShelf?.orderedTitleIds ?? [];

	// Greatest boot phase: use contender band logic
	const greatestComparisons = config?.greatestAbComparisonsCount ?? 0;
	if (shelfId === 'greatest' && favoritesOrder.length > 0 && isGreatestBootPhase(greatestComparisons)) {
		debug('Greatest boot phase: comparisons=%d', greatestComparisons);

		const bandMax = getContenderBandMax(greatestComparisons);
		const shelvedIds = getShelvedTitleIds(state);
		const shelvedSet = new Set(shelvedIds);

		// Build eligible set: shelved titles that are in Favorites order
		const eligibleInBand = new Set<string>();
		const eligibleOutsideBand = new Set<string>();
		for (let i = 0; i < favoritesOrder.length; i++) {
			const titleId = favoritesOrder[i];
			if (shelvedSet.has(titleId)) {
				if (i < bandMax) {
					eligibleInBand.add(titleId);
				} else {
					eligibleOutsideBand.add(titleId);
				}
			}
		}

		debug('Greatest boot: bandMax=%d, eligibleInBand=%d, eligibleOutsideBand=%d',
			bandMax, eligibleInBand.size, eligibleOutsideBand.size);

		// Check for challenger injection
		if (shouldInjectChallenger(rng) && eligibleOutsideBand.size > 0 && eligibleInBand.size > 0) {
			const challengerId = selectChallenger(favoritesOrder, bandMax, eligibleOutsideBand, rng);
			if (challengerId) {
				const opponentId = selectChallengerOpponent(favoritesOrder, bandMax, eligibleInBand, challengerId, rng);
				if (opponentId) {
					const [leftId, rightId] = rng.next() < 0.5
						? [challengerId, opponentId]
						: [opponentId, challengerId];
					debug('Greatest boot challenger prompt: challenger=%s, opponent=%s', challengerId, opponentId);
					return { kind: 'compare', leftId, rightId, shelfId };
				}
			}
		}

		// Normal boot comparison: rank-weighted focus + opponent selection
		if (eligibleInBand.size >= 2) {
			const focusId = selectGreatestBootFocus(favoritesOrder, bandMax, eligibleInBand, rng);
			if (focusId) {
				// Use existing opponent selection with Favorites prior
				const opponentId = selectOpponent(
					focusId,
					state,
					state.memory,
					shelfId,
					shelf,
					state.ratings,
					DEFAULT_ENGINE_CONFIG.ab.opponent,
					DEFAULT_ENGINE_CONFIG.glicko,
					now,
					rng,
					{
						favoritesOrder,
						greatestSessionCount: config?.greatestSessionCount,
						greatestPromptIndex: promptIndex,
						// Constrain opponent to within band during boot
						greatestBootBandMax: bandMax
					}
				);

				if (opponentId) {
					const [leftId, rightId] = rng.next() < 0.5
						? [focusId, opponentId]
						: [opponentId, focusId];
					debug('Greatest boot prompt: focus=%s, opponent=%s', focusId, opponentId);
					return { kind: 'compare', leftId, rightId, shelfId };
				}
			}
		}

		// Boot phase but can't form valid pair - fall through to normal flow
		debug('Greatest boot: insufficient eligible titles, falling through');
	}

	// Compute avgRD for top bias check
	const shelfTitleIds = shelf?.orderedTitleIds ?? [];
	const avgRD = computeAvgRD(shelfId, shelfTitleIds, state.ratings, state.userStates);

	// Select focus title using P_pick
	const focusId = selectFocusTitle(
		state,
		state.memory,
		shelfId,
		shelf,
		state.ratings,
		DEFAULT_ENGINE_CONFIG.ab.focus,
		DEFAULT_ENGINE_CONFIG.glicko,
		avgRD,
		now,
		rng
	);

	if (!focusId) {
		// Fallback: need at least 2 shelved titles
		const shelvedIds = getShelvedTitleIds(state);
		debug('A/B fallback: no focus title, shelvedCount=%d', shelvedIds.length);
		if (shelvedIds.length < 2) return null;

		// Random fallback with cooldown check
		const shuffled = rng.shuffle([...shelvedIds]);
		const cooldownMs = DEFAULT_ENGINE_CONFIG.ab.opponent.pairCooldownMs;

		// Try to find a valid pair that isn't in cooldown
		for (let i = 0; i < shuffled.length; i++) {
			for (let j = i + 1; j < shuffled.length; j++) {
				const leftId = shuffled[i];
				const rightId = shuffled[j];

				const lastSeen = getPairLastSeen(state.memory, shelfId, leftId, rightId);
				if (lastSeen !== null && (now - lastSeen) < cooldownMs) {
					continue;
				}

				debug('A/B using random fallback: left=%s, right=%s', leftId, rightId);
				return { kind: 'compare', leftId, rightId, shelfId };
			}
		}

		debug('A/B fallback exhausted: all pairs in cooldown');
		return null;
	}

	// Select opponent using pair utility (with progressive widening)
	const opponentId = selectOpponent(
		focusId,
		state,
		state.memory,
		shelfId,
		shelf,
		state.ratings,
		DEFAULT_ENGINE_CONFIG.ab.opponent,
		DEFAULT_ENGINE_CONFIG.glicko,
		now,
		rng,
		{
			favoritesOrder: shelfId === 'greatest' ? favoritesOrder : undefined,
			greatestSessionCount: config?.greatestSessionCount,
			greatestPromptIndex: promptIndex
		}
	);

	if (!opponentId) {
		// Opponent selection exhausted after widening attempts
		debug('A/B exhausted: no opponent found for focus=%s', focusId);
		return null;
	}

	// Randomize left/right presentation
	const [leftId, rightId] =
		rng.next() < 0.5 ? [focusId, opponentId] : [opponentId, focusId];

	debug('A/B prompt ready: focus=%s, opponent=%s (left=%s, right=%s)', focusId, opponentId, leftId, rightId);
	return { kind: 'compare', leftId, rightId, shelfId };
}

/**
 * Apply A/B result to state.
 * Updates shelf order, Glicko ratings, records pair/title fatigue,
 * and captures winner preference for profile learning.
 *
 * Hard Rule #4: No escape hatches. Result must have winner/loser.
 *
 * @returns StateDelta with shelf, rating, memory, and profile changes
 */
export function apply(state: EngineState, _prompt: ABPrompt, result: ABResult): StateDelta {
	debug('applying A/B result: winner=%s, loser=%s, shelfId=%s', result.winnerId, result.loserId, result.shelfId);

	const delta = emptyDelta();
	const config = DEFAULT_ENGINE_CONFIG;
	const now = Date.now();

	// Get or create stats for both titles
	const { stats: winnerStats } = getOrCreateStats(
		state.ratings,
		result.shelfId,
		result.winnerId,
		config.glicko
	);
	const { stats: loserStats } = getOrCreateStats(
		state.ratings,
		result.shelfId,
		result.loserId,
		config.glicko
	);

	// Update Glicko ratings
	const { winner: newWinner, loser: newLoser } = updateRatings(
		winnerStats,
		loserStats,
		config.glicko,
		now
	);

	debug(
		'ratings updated: winner %d→%d, loser %d→%d',
		winnerStats.rating,
		newWinner.rating,
		loserStats.rating,
		newLoser.rating
	);

	delta.ratingChanges = [newWinner, newLoser];

	// Memory updates (pair seen, title fatigue)
	delta.memoryChanges = {
		pairSeen: { shelfId: result.shelfId, idA: result.winnerId, idB: result.loserId },
		titleFatigue: [
			{ shelfId: result.shelfId, titleId: result.winnerId },
			{ shelfId: result.shelfId, titleId: result.loserId }
		]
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
	const initialRating = config.glicko.initialRating;
	const newOrder = [...orderSet].sort((a, b) => {
		const ratingA = ratingMap.get(a) ?? initialRating;
		const ratingB = ratingMap.get(b) ?? initialRating;
		return ratingB - ratingA;
	});

	delta.shelfChanges.push({
		shelfId: result.shelfId,
		orderedTitleIds: newOrder
	});

	// Compute profile delta for winner (weak positive signal)
	const winnerTitle = state.catalog.get(result.winnerId);
	if (winnerTitle) {
		const profileDelta = computeAbWinnerDelta(winnerTitle);
		if (profileDelta) {
			delta.profileDelta = profileDelta;
			debug('profile delta for winner: %o', profileDelta);
		}
	}

	return delta;
}
