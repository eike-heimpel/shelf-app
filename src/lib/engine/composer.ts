/**
 * Session Composer
 *
 * Builds sessions in coherent phases: discovery phase first, then A/B phase.
 * Implements Hard Rule #2 (guided sessions) and #3 (early = discovery-heavy).
 *
 * Structure:
 *   1. Discovery phase (short): build/refresh the shelved pool
 *   2. A/B phase (main): meaningful comparisons using shelved titles only
 *   3. Micro discovery top-up (optional): only if A/B pool is thin
 */

import createDebug from 'debug';
import type { EngineState, SessionPlan, PlannedBlock } from './types';
import type { HistoryEntry, ShelfId } from '../types';
import { getShelvedTitleIds, getUnratedTitleIds } from './types';
import type { RandomGenerator } from './rng';
import { isGreatestBootPhase } from './selection/greatest-bootstrap';
import { computeDiscoveryYield } from './discovery-yield';
import { config } from './config';

const debug = createDebug('shelf:composer');

export type ComposeSessionOptions = {
	greatestSessionCount?: number;
	greatestAbComparisonsCount?: number;
	favoritesSessionCount?: number;
	avgRD?: number;
	recentUnproductiveRate?: number;
	discoveryOnly?: boolean;
	// Band-restricted A/B mode (e.g., "Refine top 25")
	bandRestricted?: {
		bandStart: number;  // 0-indexed position (inclusive)
		bandEnd: number;    // 0-indexed position (exclusive)
	};
};

/**
 * Calculate preference score for a feature.
 * Uses shelfAddCounts/shelfRejectCounts if available, falls back to seen/unseen.
 */
function calculatePreference(positive: number, negative: number, smoothing = 1): number {
	return (positive + smoothing) / (positive + negative + 2 * smoothing) - 0.5;
}

/**
 * Log user profile summary at session start.
 */
function logProfileSummary(state: EngineState): void {
	const { profile } = state;
	const shelvedCount = getShelvedTitleIds(state).length;

	// Calculate preferences for all features
	const genrePrefs: Array<{ key: string; pref: number }> = [];
	const countryPrefs: Array<{ key: string; pref: number }> = [];
	const decadePrefs: Array<{ key: string; pref: number }> = [];

	// Collect all unique features (prefer new counts, fallback to old)
	const allKeys = new Set([
		...Object.keys(profile.shelfAddCounts ?? {}),
		...Object.keys(profile.shelfRejectCounts ?? {}),
		...Object.keys(profile.seenCounts),
		...Object.keys(profile.unseenCounts)
	]);

	for (const key of allKeys) {
		const positive = profile.shelfAddCounts?.[key] ?? profile.seenCounts[key] ?? 0;
		const negative = profile.shelfRejectCounts?.[key] ?? profile.unseenCounts[key] ?? 0;
		const pref = calculatePreference(positive, negative);

		if (key.startsWith('genre:')) {
			genrePrefs.push({ key: key.replace('genre:', ''), pref });
		} else if (key.startsWith('country:')) {
			countryPrefs.push({ key: key.replace('country:', ''), pref });
		} else if (key.startsWith('decade:')) {
			decadePrefs.push({ key: key.replace('decade:', ''), pref });
		}
	}

	// Sort by preference descending
	genrePrefs.sort((a, b) => b.pref - a.pref);
	countryPrefs.sort((a, b) => b.pref - a.pref);
	decadePrefs.sort((a, b) => b.pref - a.pref);

	// Log summary
	debug('═══ Session Profile Summary ═══');
	debug('Shelved titles: %d', shelvedCount);

	if (genrePrefs.length > 0) {
		const top = genrePrefs.slice(0, 5).map(g => `${g.key}(${g.pref > 0 ? '+' : ''}${g.pref.toFixed(2)})`).join(', ');
		debug('Top genres: %s', top);
	}

	if (countryPrefs.length > 0) {
		const top = countryPrefs.slice(0, 5).map(c => `${c.key}(${c.pref > 0 ? '+' : ''}${c.pref.toFixed(2)})`).join(', ');
		debug('Top countries: %s', top);
	}

	if (decadePrefs.length > 0) {
		const top = decadePrefs.slice(0, 3).map(d => `${d.key}(${d.pref > 0 ? '+' : ''}${d.pref.toFixed(2)})`).join(', ');
		debug('Top decades: %s', top);
	}

	debug('═══════════════════════════════');
}

const MIN_SESSION_LENGTH = 10;
const MAX_SESSION_LENGTH = 20;
const SHELVED_PER_EXTRA_BLOCK = 2;
const MIN_SHELVED_FOR_AB_HEAVY = 25;
const MIN_SHELVED_FOR_AB = 12;
const BOOTSTRAP_AB_COUNT = 5;
const BOOTSTRAP_MAX_DISCOVERY = 18;

const EARLY_AB_CAP = 2;
const MICRO_TOPUP_MIN = 2;
const MICRO_TOPUP_MAX = 4;

// Greatest boot phase: A/B-only session size
const GREATEST_BOOTSTRAP_AB_MIN = 4;
const GREATEST_BOOTSTRAP_AB_MAX = 6;

// Threshold: if projected shelved pool after A/B phase is below this, add micro top-up
const THIN_POOL_THRESHOLD = 4;

// Confidence push thresholds (A/B-only sessions to drive down RD)
const CONFIDENCE_PUSH_MIN_SHELVED = 20;
const CONFIDENCE_PUSH_MAX_RD = 160;
const DISCOVERY_URGENCY_THRESHOLD = 0.6;
const DISCOVERY_MAINTENANCE_CADENCE = 3;
const DISCOVERY_MAINTENANCE_MIN = 2;
const DISCOVERY_MAINTENANCE_MAX = 4;

/**
 * Compute adaptive session length based on shelved count.
 * New users get shorter sessions (fewer A/B rounds), scaling up as they build their pool.
 *
 * Formula: base 10 + 1 block per 2 shelved, capped at 20.
 */
export function computeSessionLength(shelvedCount: number): number {
	const extraBlocks = Math.floor(shelvedCount / SHELVED_PER_EXTRA_BLOCK);
	return Math.min(MIN_SESSION_LENGTH + extraBlocks, MAX_SESSION_LENGTH);
}

/**
 * Compute the rate of unproductive outcomes in recent discovery history.
 * High rate means discovery is still finding unseen titles (not hitting shelved).
 */
export function computeRecentUnproductiveRate(history: HistoryEntry[], lookback = 20): number {
	const discoveries = history.filter((e): e is Extract<HistoryEntry, { kind: 'discovery' }> =>
		e.kind === 'discovery'
	);
	const recent = discoveries.slice(-lookback);
	if (recent.length === 0) return 0;
	// Unproductive = anything other than 'shelved'
	const unproductiveCount = recent.filter((e) => e.outcome !== 'shelved').length;
	return unproductiveCount / recent.length;
}

/**
 * Compute discovery block count based on discoveryYield and bootstrap override.
 * Bootstrap phase (shelvedCount < 25) forces minimum discovery regardless of yield.
 * Post-bootstrap scales continuously by discoveryYield.
 */
function computeDiscoveryBlockCount(
	discoveryYield: number,
	sessionLength: number,
	shelvedCount: number,
	rng: RandomGenerator
): number {
	const { maxDiscoveryBlocks, minDiscoveryBlocks } = config.discoveryYield;

	// Bootstrap override: force minimum discovery when building initial pool
	if (shelvedCount < MIN_SHELVED_FOR_AB_HEAVY) {
		// Scale up during bootstrap: more discovery when fewer shelved
		const bootstrapFactor = Math.max(0.6, 1 - shelvedCount / 40);
		const blocks = Math.ceil(maxDiscoveryBlocks * bootstrapFactor);
		return rng.range(Math.max(minDiscoveryBlocks, blocks - 1), blocks + 1);
	}

	// Post-bootstrap: scale by discoveryYield
	const targetBlocks = Math.ceil(maxDiscoveryBlocks * discoveryYield);
	const blocks = Math.max(minDiscoveryBlocks, targetBlocks);

	// Add ±1 randomness for variety
	return rng.range(Math.max(1, blocks - 1), blocks + 1);
}

/**
 * Determine if discovery selection should use conservative mode.
 * Conservative = popularity floor, clamped personalization, no epsilon exploration.
 * Used during bootstrap phase (shelvedCount < 25).
 */
function computeIsDiscoveryConservative(shelvedCount: number): boolean {
	return shelvedCount < MIN_SHELVED_FOR_AB_HEAVY;
}

/**
 * Compose a session plan based on current state.
 *
 * Hard Rule #2: App chooses composition. User sees single "Start session" CTA.
 * Hard Rule #3: Early phase = frequent discovery to build shelved pool.
 * Hard Rule #5: Variation from sampling, not UI (via title sampling, not structure switching).
 *
 * Sessions follow a 2-phase structure (discovery → A/B) with optional micro top-up.
 * Once in A/B phase, we don't bounce back to discovery unless pool is thin.
 */
export function composeSession(
	state: EngineState,
	rng: RandomGenerator,
	targetShelfId: ShelfId = 'favorites',
	options?: ComposeSessionOptions
): SessionPlan {
	const shelvedCount = getShelvedTitleIds(state).length;
	const sessionLength = computeSessionLength(shelvedCount);
	const unratedCount = getUnratedTitleIds(state).length;
	const catalogSize = state.catalogTitleIds.length;

	// Compute discovery yield (continuous 0-1 metric of catalog discovery potential)
	const discoveryYield = computeDiscoveryYield(
		unratedCount,
		catalogSize,
		state.memory.smoothedBadRate
	);

	// Compute discovery mode flags
	const isDiscoveryConservative = computeIsDiscoveryConservative(shelvedCount);

	// Log profile summary at session start
	logProfileSummary(state);

	debug(
		'composing session: shelfId=%s, shelvedCount=%d, sessionLength=%d, unratedCount=%d, discoveryYield=%.3f, smoothedBadRate=%.3f, isDiscoveryConservative=%s',
		targetShelfId,
		shelvedCount,
		sessionLength,
		unratedCount,
		discoveryYield,
		state.memory.smoothedBadRate,
		isDiscoveryConservative
	);

	const blocks: PlannedBlock[] = [];

	// Build block config for A/B blocks
	const abBlockConfig = {
		targetShelfId,
		greatestSessionCount: options?.greatestSessionCount,
		greatestAbComparisonsCount: options?.greatestAbComparisonsCount
	};

	// Build block config for discovery blocks (with conservative mode)
	const discoveryBlockConfig = {
		isDiscoveryConservative
	};

	// Discovery-only session: expand the shelved pool without A/B comparisons
	if (options?.discoveryOnly) {
		const discoveryCount = Math.min(sessionLength, unratedCount);
		debug('discovery-only session: %d discovery blocks', discoveryCount);
		for (let i = 0; i < discoveryCount; i++) {
			blocks.push({ type: 'discovery', config: discoveryBlockConfig });
		}
		return { blocks, isDiscoveryConservative };
	}

	// Band-restricted session: A/B-only within a specific shelf band (e.g., top 25)
	if (options?.bandRestricted) {
		const { bandStart, bandEnd } = options.bandRestricted;
		const bandAbBlockConfig = {
			targetShelfId,
			greatestSessionCount: options?.greatestSessionCount,
			bandRestricted: { bandStart, bandEnd }
		};

		// Shorter session length for band-restricted (10-12 blocks)
		const bandSessionLength = Math.min(12, Math.max(10, sessionLength));
		debug(
			'band-restricted session: band=[%d,%d), blocks=%d',
			bandStart,
			bandEnd,
			bandSessionLength
		);

		for (let i = 0; i < bandSessionLength; i++) {
			blocks.push({ type: 'ab', config: bandAbBlockConfig });
		}
		return { blocks, isDiscoveryConservative };
	}

	// Greatest boot phase: A/B-only sessions until ~30 comparisons
	// After boot, Greatest uses same session composition as Favorites
	const greatestComparisons = options?.greatestAbComparisonsCount ?? 0;
	if (targetShelfId === 'greatest' && isGreatestBootPhase(greatestComparisons)) {
		const abCount = rng.range(GREATEST_BOOTSTRAP_AB_MIN, GREATEST_BOOTSTRAP_AB_MAX);

		debug(
			'greatest boot phase (A/B-only): comparisons=%d, abCount=%d',
			greatestComparisons,
			abCount
		);

		// A/B-only: no discovery blocks during boot phase
		for (let i = 0; i < abCount; i++) {
			blocks.push({ type: 'ab', config: abBlockConfig });
		}

		return { blocks, isDiscoveryConservative: false };
	}

	// Bootstrap session: discovery until threshold reached, then A/B as a "taste" (gated by readiness)
	if (shelvedCount < MIN_SHELVED_FOR_AB) {
		const discoveryCount = Math.min(BOOTSTRAP_MAX_DISCOVERY, unratedCount);
		const shelvedAfterDiscovery = shelvedCount + estimateShelvedFromDiscovery(discoveryCount);
		const eligibleABCount = Math.min(BOOTSTRAP_AB_COUNT, Math.max(0, shelvedAfterDiscovery - 4));
		debug(
			'bootstrap mode: shelvedCount=%d < threshold=%d, discoveryCount=%d, shelvedAfterDiscovery=%d, eligibleABCount=%d',
			shelvedCount,
			MIN_SHELVED_FOR_AB,
			discoveryCount,
			shelvedAfterDiscovery,
			eligibleABCount
		);
		for (let i = 0; i < discoveryCount; i++) {
			blocks.push({ type: 'discovery', config: discoveryBlockConfig });
		}
		for (let i = 0; i < eligibleABCount; i++) {
			blocks.push({ type: 'ab', config: abBlockConfig });
		}
		return { blocks, bootstrapThreshold: MIN_SHELVED_FOR_AB, isDiscoveryConservative };
	}

	// Confidence push: A/B-only sessions when user has enough titles but high RD
	// Only applies when NOT in bootstrap mode (i.e., past MIN_SHELVED_FOR_AB_HEAVY)
	if (targetShelfId === 'favorites' && shelvedCount >= CONFIDENCE_PUSH_MIN_SHELVED && shelvedCount >= MIN_SHELVED_FOR_AB_HEAVY) {
		const avgRD = options?.avgRD ?? 350;
		const recentUnproductiveRate = options?.recentUnproductiveRate ?? 0;
		const sessionCount = options?.favoritesSessionCount ?? 0;

		const needsConfidencePush = avgRD > CONFIDENCE_PUSH_MAX_RD;
		const discoveryUrgent = recentUnproductiveRate >= DISCOVERY_URGENCY_THRESHOLD;
		const maintenanceSession = sessionCount % DISCOVERY_MAINTENANCE_CADENCE === DISCOVERY_MAINTENANCE_CADENCE - 1;

		debug(
			'confidence push check: avgRD=%d, recentUnproductiveRate=%.2f, sessionCount=%d, needsPush=%s, discoveryUrgent=%s, maintenance=%s',
			avgRD,
			recentUnproductiveRate,
			sessionCount,
			needsConfidencePush,
			discoveryUrgent,
			maintenanceSession
		);

		if (needsConfidencePush && !discoveryUrgent) {
			if (maintenanceSession && unratedCount > 0) {
				// Maintenance session: small discovery phase + A/B
				const discoveryCount = Math.min(
					rng.range(DISCOVERY_MAINTENANCE_MIN, DISCOVERY_MAINTENANCE_MAX),
					unratedCount
				);
				const abCount = sessionLength - discoveryCount;
				debug('confidence push with maintenance discovery: %d discovery, %d ab', discoveryCount, abCount);
				for (let i = 0; i < discoveryCount; i++) {
					blocks.push({ type: 'discovery', config: discoveryBlockConfig });
				}
				for (let i = 0; i < abCount; i++) {
					blocks.push({ type: 'ab', config: abBlockConfig });
				}
				return { blocks, isDiscoveryConservative };
			} else {
				// Pure A/B-only session
				debug('confidence push: A/B-only session (%d blocks)', sessionLength);
				for (let i = 0; i < sessionLength; i++) {
					blocks.push({ type: 'ab', config: abBlockConfig });
				}
				return { blocks, isDiscoveryConservative };
			}
		}
	}

	// Compute discovery phase size based on discoveryYield
	const discoveryBlockCount = computeDiscoveryBlockCount(discoveryYield, sessionLength, shelvedCount, rng);
	let abCap: number | undefined;

	// Cap A/B at 2 when in bootstrap phase (shelvedCount < MIN_SHELVED_FOR_AB_HEAVY)
	if (shelvedCount < MIN_SHELVED_FOR_AB_HEAVY) {
		abCap = EARLY_AB_CAP;
	}

	debug(
		'discovery phase: discoveryBlockCount=%d (yield=%.3f), abCap=%s',
		discoveryBlockCount,
		discoveryYield,
		abCap ?? 'none'
	);

	// Phase 1: Discovery phase
	const actualDiscoverySize = Math.min(discoveryBlockCount, unratedCount, sessionLength);
	for (let i = 0; i < actualDiscoverySize; i++) {
		blocks.push({ type: 'discovery', config: discoveryBlockConfig });
	}

	// Phase 2: A/B phase (remainder of session, potentially capped)
	let abPhaseSize = sessionLength - blocks.length;
	if (abCap !== undefined) {
		abPhaseSize = Math.min(abPhaseSize, abCap);
	}
	for (let i = 0; i < abPhaseSize; i++) {
		blocks.push({ type: 'ab', config: abBlockConfig });
	}

	// Phase 3: Micro discovery top-up (only if pool is getting thin and not in bootstrap)
	if (shelvedCount >= MIN_SHELVED_FOR_AB_HEAVY) {
		const projectedShelved = shelvedCount + estimateShelvedFromDiscovery(actualDiscoverySize);
		const remainingUnrated = unratedCount - actualDiscoverySize;
		if (remainingUnrated > 0 && projectedShelved < THIN_POOL_THRESHOLD) {
			const topupSize = Math.min(
				rng.range(MICRO_TOPUP_MIN, MICRO_TOPUP_MAX),
				remainingUnrated
			);
			debug(
				'micro top-up: projectedShelved=%d < threshold=%d, adding %d discovery blocks',
				projectedShelved,
				THIN_POOL_THRESHOLD,
				topupSize
			);
			for (let i = 0; i < topupSize; i++) {
				blocks.push({ type: 'discovery', config: discoveryBlockConfig });
			}
		}
	}

	const discoveryCount = blocks.filter((b) => b.type === 'discovery').length;
	const abCount = blocks.filter((b) => b.type === 'ab').length;
	debug('plan complete: %d discovery, %d ab blocks', discoveryCount, abCount);

	return { blocks, isDiscoveryConservative };
}



/**
 * Estimate shelved titles gained from discovery blocks.
 * Assumes ~50% of discoveries result in "shelved" (rough heuristic).
 */
function estimateShelvedFromDiscovery(discoveryBlockCount: number): number {
	return Math.floor(discoveryBlockCount * 0.5);
}
