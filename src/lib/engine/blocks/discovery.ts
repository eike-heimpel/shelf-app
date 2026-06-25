/**
 * Discovery Block
 *
 * Classify one title → shelved | rejected_seen | watchlist | rejected_unseen
 * Captures shelf-fit intent, not just seen-likelihood.
 */

import createDebug from 'debug';
import type {
	EngineState,
	BlockConfig,
	DiscoveryPrompt,
	DiscoveryResult,
	StateDelta
} from '../types';
import type { RandomGenerator } from '../rng';
import { emptyDelta, getUnratedTitleIds } from '../types';
import { selectDiscoveryTitle } from '../selection';
import { DEFAULT_ENGINE_CONFIG } from '../config';
import { updateSmoothedBadRate } from '../discovery-yield';
import { computeProfileDelta } from '../features';

const debug = createDebug('shelf:block:discovery');

/**
 * Generate a discovery prompt.
 * Uses P_shelf distribution to pick likely-shelf-fit titles.
 *
 * @returns DiscoveryPrompt or null if no unrated titles remain
 */
export function generate(state: EngineState, config: BlockConfig | undefined, rng: RandomGenerator): DiscoveryPrompt | null {
	// Extract conservative mode from block config
	const isDiscoveryConservative = config?.isDiscoveryConservative ?? false;

	// Try smart selection first
	const titleId = selectDiscoveryTitle(
		state,
		state.memory,
		state.catalog,
		DEFAULT_ENGINE_CONFIG.discovery,
		state.profile,
		rng,
		isDiscoveryConservative
	);

	if (titleId) {
		debug('generating discovery prompt: titleId=%s (smart selection, conservative=%s)', titleId, isDiscoveryConservative);
		return { kind: 'discovery', titleId };
	}

	// Fallback to random if selection fails (e.g., empty catalog map)
	const unratedIds = getUnratedTitleIds(state);
	const candidates = config?.excludeIds
		? unratedIds.filter((id) => !config.excludeIds!.includes(id))
		: unratedIds;

	if (candidates.length === 0) {
		return null;
	}

	const fallbackId = rng.pick(candidates);
	if (!fallbackId) return null;

	debug('discovery fallback: smart selection failed, using random titleId=%s', fallbackId);
	return { kind: 'discovery', titleId: fallbackId };
}

/**
 * Apply discovery result to state.
 * Updates userState with the user's outcome and records discovery cooldown.
 * Updates smoothedBadRate based on whether discovery was productive.
 * Computes profile delta for preference learning.
 *
 * @returns StateDelta with the user state change, memory update, and profile delta
 */
export function apply(
	state: EngineState,
	prompt: DiscoveryPrompt,
	result: DiscoveryResult
): StateDelta {
	debug('applying discovery result: titleId=%s, outcome=%s', result.titleId, result.outcome);

	const delta = emptyDelta();

	// Map outcome to title state (outcome IS the TitleState now)
	const titleState = result.outcome;

	delta.userStateChanges.push({
		titleId: prompt.titleId,
		state: titleState,
		lastTouchedAt: Date.now(),
		// Set watchlist flag if outcome is watchlist
		...(result.outcome === 'watchlist' && {
			watchlist: true,
			watchlistedAt: Date.now()
		})
	});

	// Only 'shelved' is productive for building the ranked shelf
	const wasProductive = result.outcome === 'shelved';
	const newSmoothedBadRate = updateSmoothedBadRate(state.memory.smoothedBadRate, wasProductive);

	// Record discovery cooldown and update smoothed bad rate
	delta.memoryChanges = {
		discoveryCleared: prompt.titleId,
		smoothedBadRate: newSmoothedBadRate
	};

	// Compute profile delta for preference learning
	const title = state.catalog.get(prompt.titleId);
	if (title) {
		const profileDelta = computeProfileDelta(title, result.outcome);
		if (profileDelta) {
			delta.profileDelta = profileDelta;
			debug('profile delta: %o', profileDelta);
		}
	}

	return delta;
}
