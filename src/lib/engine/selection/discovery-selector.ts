/**
 * Discovery Selector
 *
 * Implements P_shelf distribution for discovery title selection.
 * Includes personalization based on learned user preferences.
 * Spec reference: Engine Spec v1.1, Section 3.1 + 4.1
 */

import createDebug from 'debug';
import type { EngineMemory, UserProfile } from '$lib/types';
import type { CatalogTitle } from '$lib/catalog/types';
import type { DiscoveryConfig } from '../config';
import { isInDiscoveryCooldown } from '$lib/stores/memory';
import { extractFeatures } from '../features';
import type { RandomGenerator } from '../rng';
import { getUnratedTitleIds, type EngineState } from '../types';

const debug = createDebug('shelf:selector:discovery');

interface DiscoveryCandidate {
	titleId: string;
	score: number;
}

/**
 * Compute personalization bias for a title based on user profile.
 * Uses shelfAddCounts/shelfRejectCounts if available, falls back to seen/unseen.
 * Returns sum of bias(key) for all features, where:
 *   pref(key) = (positive + s) / (positive + negative + 2*s)
 *   bias(key) = pref(key) - 0.5
 */
function computePersonalizationScore(
	title: CatalogTitle,
	profile: UserProfile,
	smoothing: number
): number {
	const features = extractFeatures(title);
	let totalBias = 0;

	for (const key of features) {
		// Use shelfAddCounts/shelfRejectCounts if available, fallback to seen/unseen
		const positive = profile.shelfAddCounts?.[key] ?? profile.seenCounts[key] ?? 0;
		const negative = profile.shelfRejectCounts?.[key] ?? profile.unseenCounts[key] ?? 0;
		const pref = (positive + smoothing) / (positive + negative + 2 * smoothing);
		const bias = pref - 0.5;
		totalBias += bias;
	}

	return totalBias;
}

/**
 * Log simple list of top candidates.
 */
function logTopCandidates(
	candidates: DiscoveryCandidate[],
	catalog: Map<string, CatalogTitle>,
	profile: UserProfile,
	config: DiscoveryConfig
): void {
	const topN = Math.min(10, candidates.length);
	const list: Array<{ title: string; score: number; pop: number; pers: number }> = [];

	for (let i = 0; i < topN; i++) {
		const candidate = candidates[i];
		const title = catalog.get(candidate.titleId);
		if (!title) continue;

		const pop = config.weights.popularity * (title.popularity ?? 0.5);
		const pers = config.weights.personalization * computePersonalizationScore(title, profile, config.smoothing);

		list.push({
			title: title.name,
			score: candidate.score,
			pop: Math.round(pop * 1000) / 1000,
			pers: Math.round(pers * 1000) / 1000
		});
	}

	debug('Top discovery candidates (popularity + personalization):');
	debug('%o', list);
}

/**
 * Log details for the selected title.
 */
function logSelectedTitle(
	titleId: string,
	candidates: DiscoveryCandidate[],
	catalog: Map<string, CatalogTitle>,
	profile: UserProfile,
	config: DiscoveryConfig
): void {
	const title = catalog.get(titleId);
	if (!title) return;

	const rank = candidates.findIndex((c) => c.titleId === titleId) + 1;
	const candidate = candidates.find((c) => c.titleId === titleId);
	if (!candidate) return;

	const pop = config.weights.popularity * (title.popularity ?? 0.5);
	const pers = config.weights.personalization * computePersonalizationScore(title, profile, config.smoothing);

	const popRounded = Math.round(pop * 1000) / 1000;
	const persRounded = Math.round(pers * 1000) / 1000;
	const scoreRounded = Math.round(candidate.score * 1000) / 1000;

	debug(`→ Selected: #${rank} "${title.name}" | score=${scoreRounded} (pop=${popRounded}, pers=${persRounded})`);
}

/**
 * Select a title for discovery using P_shelf distribution.
 *
 * Algorithm:
 * 1. Get unrated titles not in discovery cooldown (with fallback if pool too small)
 * 2. Score by: popularity prior + personalization bias (with conservative mode adjustments)
 * 3. Take top N, sample with epsilon exploration (disabled in conservative mode)
 */
export function selectDiscoveryTitle(
	state: EngineState,
	memory: EngineMemory,
	catalog: Map<string, CatalogTitle>,
	config: DiscoveryConfig,
	profile: UserProfile,
	rng: RandomGenerator,
	isDiscoveryConservative: boolean = false
): string | null {
	const unratedIds = getUnratedTitleIds(state);

	// Filter: not in discovery cooldown
	let eligible = unratedIds.filter((id) => !isInDiscoveryCooldown(memory, id));

	debug('selecting discovery title: unrated=%d, eligible=%d (after cooldown), conservative=%s',
		unratedIds.length, eligible.length, isDiscoveryConservative);

	// Fallback: if pool too small after cooldown, relax cooldown constraint
	if (eligible.length < 5 && unratedIds.length > eligible.length) {
		debug('relaxing cooldown: eligible=%d < 5, using all unrated=%d', eligible.length, unratedIds.length);
		eligible = unratedIds;
	}

	if (eligible.length === 0) {
		return null;
	}

	// Score candidates with conservative mode adjustments
	const candidates: DiscoveryCandidate[] = eligible
		.map((titleId) => {
			const title = catalog.get(titleId);
			if (!title) return null;

			// Popularity term (with floor in conservative mode)
			let pop = title.popularity ?? 0.5;
			if (isDiscoveryConservative) {
				pop = Math.max(pop, config.popularityFloorEarly);
			}
			const popWeighted = config.weights.popularity * pop;

			// Personalization term (clamped and scaled by mode)
			let persRaw = computePersonalizationScore(title, profile, config.smoothing);
			// Clamp raw personalization to [-0.5, +0.5]
			persRaw = Math.max(-0.5, Math.min(0.5, persRaw));

			let pers: number;
			if (isDiscoveryConservative) {
				// Conservative: limit negative impact, reduce scale
				const clamped = Math.max(config.personalizationMinEarly, Math.min(config.personalizationMax, persRaw));
				pers = config.weights.personalization * clamped * config.personalizationScaleEarly;
			} else {
				// Normal: full personalization
				const clamped = Math.max(config.personalizationMinNormal, Math.min(config.personalizationMax, persRaw));
				pers = config.weights.personalization * clamped * config.personalizationScaleNormal;
			}

			const score = popWeighted + pers;
			return { titleId, score };
		})
		.filter((c): c is DiscoveryCandidate => c !== null);

	if (candidates.length === 0) {
		return null;
	}

	// Sort by score descending
	candidates.sort((a, b) => b.score - a.score);

	// Log simple list of top candidates
	logTopCandidates(candidates, catalog, profile, config);

	// Take top N (gracefully handle small pools)
	const effectiveTopN = Math.min(config.topN, candidates.length);
	const topN = candidates.slice(0, effectiveTopN);

	// Epsilon-greedy: explore with probability epsilon (disabled in conservative mode)
	const epsilon = isDiscoveryConservative ? config.epsilonEarly : config.epsilonNormal;
	const r = rng.next();
	if (r < epsilon && candidates.length > effectiveTopN) {
		debug('epsilon exploration: random=%.3f < epsilon=%.3f', r, epsilon);
		// Random from remaining
		const rest = candidates.slice(effectiveTopN);
		const selected = rng.pick(rest)?.titleId;
		if (selected) {
			logSelectedTitle(selected, candidates, catalog, profile, config);
			return selected;
		}
	}

	// Sample from top N proportionally to score
	const totalScore = topN.reduce((sum, c) => sum + c.score, 0);
	if (totalScore === 0) {
		const selected = rng.pick(topN)!.titleId;
		logSelectedTitle(selected, candidates, catalog, profile, config);
		return selected;
	}

	let rSample = rng.next() * totalScore;
	for (const c of topN) {
		rSample -= c.score;
		if (rSample <= 0) {
			logSelectedTitle(c.titleId, candidates, catalog, profile, config);
			return c.titleId;
		}
	}

	const fallback = topN[topN.length - 1];
	logSelectedTitle(fallback.titleId, candidates, catalog, profile, config);
	return fallback.titleId;
}
