/**
 * Engine Types
 *
 * Pure data types for the session engine. No store dependencies.
 */

import type {
	UserTitleState,
	Shelf,
	Prompt,
	Result,
	Snapshot,
	ShelfId,
	ShelfTitleStats,
	EngineMemory,
	UserProfile,
	Title,
	DiscoveryOutcome,
	ProfileDelta
} from '$lib/types';
import type { CatalogTitle } from '$lib/catalog/types';
import type { RandomGenerator } from './rng';

/**
 * Input state for engine functions.
 * Snapshot of current app state, passed in from stores.
 */
export interface EngineState {
	userStates: UserTitleState[];
	shelves: Shelf[];
	catalogTitleIds: string[];
	ratings: ShelfTitleStats[];
	memory: EngineMemory;
	catalog: Map<string, CatalogTitle>;
	profile: UserProfile;
}

/**
 * Output from applying a result to state.
 * Describes what changed, applied by store layer.
 */
export interface StateDelta {
	userStateChanges: UserTitleState[];
	shelfChanges: { shelfId: ShelfId; orderedTitleIds: string[] }[];
	ratingChanges?: ShelfTitleStats[];
	memoryChanges?: {
		pairSeen?: { shelfId: ShelfId; idA: string; idB: string };
		titleFatigue?: { shelfId: ShelfId; titleId: string }[];
		discoveryCleared?: string;
		smoothedBadRate?: number;
	};
	/** Profile preference updates from discovery outcomes */
	profileDelta?: ProfileDelta;
}

/**
 * Configuration for block generation.
 */
export interface BlockConfig {
	excludeIds?: string[];
	targetShelfId?: ShelfId;
	greatestSessionCount?: number;
	greatestAbComparisonsCount?: number;
	// Band-restricted A/B mode: only select pairs from within this band
	bandRestricted?: {
		bandStart: number;  // 0-indexed position (inclusive)
		bandEnd: number;    // 0-indexed position (exclusive)
	};
	// Discovery selection mode: conservative = popularity floor, clamped personalization, no epsilon
	isDiscoveryConservative?: boolean;
}

/**
 * Block type identifier.
 */
export type BlockType = 'discovery' | 'ab';

/**
 * A planned block in a session.
 */
export interface PlannedBlock {
	type: BlockType;
	config?: BlockConfig;
}

/**
 * Session plan produced by composer.
 */
export interface SessionPlan {
	blocks: PlannedBlock[];
	/** If set, skip remaining discovery blocks once shelvedCount reaches this threshold */
	bootstrapThreshold?: number;
	/** Whether discovery selection should use conservative mode */
	isDiscoveryConservative?: boolean;
}

/**
 * Discovery prompt and result types (narrowed from Prompt/Result).
 */
export type DiscoveryPrompt = { kind: 'discovery'; titleId: string };
export type DiscoveryResult = { kind: 'discovery'; titleId: string; outcome: DiscoveryOutcome };

/**
 * A/B prompt and result types (narrowed from Prompt/Result).
 */
export type ABPrompt = { kind: 'compare'; leftId: string; rightId: string; shelfId: ShelfId };
export type ABResult = { kind: 'compare'; winnerId: string; loserId: string; shelfId: ShelfId };

/**
 * Session context for tracking progress within a session.
 */
export interface SessionContext {
	plan: SessionPlan;
	currentIndex: number;
	results: Result[];
	deltas: StateDelta[];
	rng: RandomGenerator;
}

/**
 * Helper to create empty delta.
 */
export function emptyDelta(): StateDelta {
	return { userStateChanges: [], shelfChanges: [] };
}

/**
 * Helper to get shelved title IDs from state.
 */
export function getShelvedTitleIds(state: EngineState): string[] {
	return state.userStates.filter((s) => s.state === 'shelved').map((s) => s.titleId);
}

/**
 * Helper to get unrated title IDs from state.
 */
export function getUnratedTitleIds(state: EngineState): string[] {
	const ratedIds = new Set(state.userStates.map((s) => s.titleId));
	return state.catalogTitleIds.filter((id) => !ratedIds.has(id));
}

/**
 * Build a catalog map from titles, applying defaults for missing CatalogTitle fields.
 */
export function buildCatalogMap(titles: Title[]): Map<string, CatalogTitle> {
	const catalog = new Map<string, CatalogTitle>();
	for (const t of titles) {
		const year = t.year ?? 0;
		const catalogTitle: CatalogTitle = {
			id: t.id,
			name: t.name,
			year,
			genres: t.genres ?? [],
			countries: t.countries ?? [],
			decade: t.decade ?? (year > 0 ? `${Math.floor(year / 10) * 10}s` : ''),
			moods: t.moods ?? [],
			popularity: (t as CatalogTitle).popularity ?? 0.5,
			externalIds: t.externalIds
		};
		catalog.set(t.id, catalogTitle);
	}
	return catalog;
}
