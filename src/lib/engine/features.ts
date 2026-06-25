/**
 * Feature Extraction & Profile Updates
 *
 * Centralized logic for personalized discovery selection.
 * Feature keys: genre:X, country:X, decade:X
 *
 * THE PROFILE UPDATE ALGORITHM LIVES HERE.
 * To iterate on personalization, modify:
 *   - extractFeatures(): what signals we track
 *   - computeProfileDelta(): when/how we update based on outcomes
 *   - applyProfileDelta(): how deltas combine with existing profile
 */

import type { Title, UserProfile, ProfileDelta, DiscoveryOutcome } from '$lib/types';

export function extractFeatures(title: Title): string[] {
	const features: string[] = [];
	for (const g of title.genres ?? []) {
		features.push(`genre:${g}`);
	}
	for (const c of title.countries ?? []) {
		features.push(`country:${c}`);
	}
	if (title.decade) {
		features.push(`decade:${title.decade}`);
	}
	return features;
}

export function updateProfileForSeen(profile: UserProfile, features: string[]): UserProfile {
	const seenCounts = { ...profile.seenCounts };
	for (const f of features) {
		seenCounts[f] = (seenCounts[f] ?? 0) + 1;
	}
	return { ...profile, seenCounts };
}

export function updateProfileForUnseen(profile: UserProfile, features: string[]): UserProfile {
	const unseenCounts = { ...profile.unseenCounts };
	for (const f of features) {
		unseenCounts[f] = (unseenCounts[f] ?? 0) + 1;
	}
	return { ...profile, unseenCounts };
}

export function updateProfileForShelfAdd(profile: UserProfile, features: string[]): UserProfile {
	const shelfAddCounts = { ...profile.shelfAddCounts };
	for (const f of features) {
		shelfAddCounts[f] = (shelfAddCounts[f] ?? 0) + 1;
	}
	return { ...profile, shelfAddCounts };
}

export function updateProfileForShelfReject(profile: UserProfile, features: string[]): UserProfile {
	const shelfRejectCounts = { ...profile.shelfRejectCounts };
	for (const f of features) {
		shelfRejectCounts[f] = (shelfRejectCounts[f] ?? 0) + 1;
	}
	return { ...profile, shelfRejectCounts };
}

/** Weight for watchlist signal (weaker than shelved since user hasn't watched yet) */
const WATCHLIST_WEIGHT = 0.3;

/** Weight for A/B comparison winner (relative preference, not absolute) */
export const AB_WINNER_WEIGHT = 0.3;

/**
 * Compute a profile delta from a discovery outcome.
 *
 * This is the core algorithm for what signals we capture.
 * Signal strengths:
 *   - 'shelved': strong positive (weight 1.0) → shelfAdds
 *   - 'rejected_seen': strong negative (weight 1.0) → shelfRejects
 *   - 'watchlist': weak positive (weight 0.3) → shelfAdds (anticipatory interest)
 *   - 'rejected_unseen': no signal (could be unfamiliarity, not dislike)
 *
 * @returns ProfileDelta or null if no update needed
 */
export function computeProfileDelta(title: Title, outcome: DiscoveryOutcome): ProfileDelta | null {
	const features = extractFeatures(title);
	if (features.length === 0) {
		return null;
	}

	if (outcome === 'shelved') {
		return { shelfAdds: features };
	}

	if (outcome === 'rejected_seen') {
		return { shelfRejects: features };
	}

	if (outcome === 'watchlist') {
		return { shelfAdds: features, weight: WATCHLIST_WEIGHT };
	}

	// rejected_unseen = no signal (could be unfamiliarity, not dislike)
	return null;
}

/**
 * Apply a profile delta to an existing profile.
 * Respects the weight field for fractional increments.
 *
 * @returns New profile with delta applied
 */
export function applyProfileDelta(profile: UserProfile, delta: ProfileDelta): UserProfile {
	let result = profile;
	const weight = delta.weight ?? 1.0;

	if (delta.shelfAdds && delta.shelfAdds.length > 0) {
		const shelfAddCounts = { ...result.shelfAddCounts };
		for (const f of delta.shelfAdds) {
			shelfAddCounts[f] = (shelfAddCounts[f] ?? 0) + weight;
		}
		result = { ...result, shelfAddCounts };
	}

	if (delta.shelfRejects && delta.shelfRejects.length > 0) {
		const shelfRejectCounts = { ...result.shelfRejectCounts };
		for (const f of delta.shelfRejects) {
			shelfRejectCounts[f] = (shelfRejectCounts[f] ?? 0) + weight;
		}
		result = { ...result, shelfRejectCounts };
	}

	return result;
}

/**
 * Compute a profile delta from an A/B comparison winner.
 * Winner's features get a weak positive signal.
 *
 * @returns ProfileDelta or null if title not found
 */
export function computeAbWinnerDelta(title: Title): ProfileDelta | null {
	const features = extractFeatures(title);
	if (features.length === 0) {
		return null;
	}
	return { shelfAdds: features, weight: AB_WINNER_WEIGHT };
}
