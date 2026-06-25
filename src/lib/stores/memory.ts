/**
 * Memory Store
 *
 * Persists engine memory for cooldowns and fatigue tracking.
 * - pairLastSeenAt: tracks when pairs were last compared (for pair cooldown)
 * - recentTitlesQueue: tracks recently compared titles per shelf (for title fatigue)
 * - discoveryCooldownQueue: tracks recently discovered titles (for discovery cooldown)
 */

import type { EngineMemory, PairKey, ShelfId } from '$lib/types';
import { createPersistedStore } from '$lib/storage';
import { DEFAULT_ENGINE_CONFIG } from '$lib/engine/config';

const initialMemory: EngineMemory = {
	pairLastSeenAt: {},
	recentTitlesQueue: {},
	discoveryCooldownQueue: [],
	smoothedBadRate: 0.5,
};

export const memoryStore = createPersistedStore<EngineMemory>(
	'shelf_memory',
	initialMemory
);

const MAX_PAIR_HISTORY = 500;

/**
 * Create canonical pair key (sorted to ensure A-B = B-A).
 */
export function makePairKey(shelfId: ShelfId, idA: string, idB: string): PairKey {
	const [min, max] = idA < idB ? [idA, idB] : [idB, idA];
	return `${shelfId}:${min}:${max}`;
}

/**
 * Record a pair comparison, evicting oldest if over limit.
 */
export function recordPairSeen(
	memory: EngineMemory,
	shelfId: ShelfId,
	idA: string,
	idB: string,
	timestamp: number
): EngineMemory {
	const key = makePairKey(shelfId, idA, idB);
	const newPairLastSeenAt: Record<PairKey, number> = {
		...memory.pairLastSeenAt,
		[key]: timestamp,
	};

	// Evict oldest if over limit
	const keys = Object.keys(newPairLastSeenAt) as PairKey[];
	if (keys.length > MAX_PAIR_HISTORY) {
		const sorted = keys.sort(
			(a, b) => (newPairLastSeenAt[a] ?? 0) - (newPairLastSeenAt[b] ?? 0)
		);
		const toEvict = sorted.slice(0, keys.length - MAX_PAIR_HISTORY);
		for (const k of toEvict) {
			delete newPairLastSeenAt[k];
		}
	}

	return { ...memory, pairLastSeenAt: newPairLastSeenAt };
}

/**
 * Record title fatigue (add to recent queue for shelf).
 */
export function recordTitleFatigue(
	memory: EngineMemory,
	shelfId: ShelfId,
	titleId: string
): EngineMemory {
	const queue = memory.recentTitlesQueue[shelfId] ?? [];
	const maxSize = DEFAULT_ENGINE_CONFIG.ab.titleFatigueSize;

	// Remove if already present, add to end
	const filtered = queue.filter((id) => id !== titleId);
	const newQueue = [...filtered, titleId].slice(-maxSize);

	return {
		...memory,
		recentTitlesQueue: {
			...memory.recentTitlesQueue,
			[shelfId]: newQueue,
		},
	};
}

/**
 * Record discovered title (add to cooldown queue).
 */
export function recordDiscoveryCleared(
	memory: EngineMemory,
	titleId: string
): EngineMemory {
	const maxSize = DEFAULT_ENGINE_CONFIG.discovery.cooldownTitles;
	const queue = memory.discoveryCooldownQueue;
	const filtered = queue.filter((id) => id !== titleId);
	const newQueue = [...filtered, titleId].slice(-maxSize);

	return { ...memory, discoveryCooldownQueue: newQueue };
}

/**
 * Check if title is in discovery cooldown.
 */
export function isInDiscoveryCooldown(memory: EngineMemory, titleId: string): boolean {
	return memory.discoveryCooldownQueue.includes(titleId);
}

/**
 * Check if title is in fatigue for shelf.
 */
export function isInTitleFatigue(
	memory: EngineMemory,
	shelfId: ShelfId,
	titleId: string
): boolean {
	return (memory.recentTitlesQueue[shelfId] ?? []).includes(titleId);
}

/**
 * Get pair last seen timestamp (null if never).
 */
export function getPairLastSeen(
	memory: EngineMemory,
	shelfId: ShelfId,
	idA: string,
	idB: string
): number | null {
	const key = makePairKey(shelfId, idA, idB);
	return memory.pairLastSeenAt[key] ?? null;
}

/**
 * Get count of recent appearances for a title across all shelves.
 */
export function getTitleFatigueCount(
	memory: EngineMemory,
	titleId: string
): number {
	let count = 0;
	for (const queue of Object.values(memory.recentTitlesQueue)) {
		if (queue.includes(titleId)) count++;
	}
	return count;
}
