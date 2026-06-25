import type { ShelfId, ShelfTitleStats, UserTitleState } from '../types';
import type { UIState } from '../stores/ui';
import type { EngineState } from './types';
import { getUnratedTitleIds } from './types';
import { isGreatestUnlocked } from './greatest-unlock';

const MIN_COMPARISONS_FOR_GREATEST_BOOST = 10;
const DISCOVERY_NEED_THRESHOLD = 0.3;

export interface ShelfNeedScore {
	shelfId: ShelfId;
	needScore: number;
	avgRD: number;
	comparisonsCount: number;
}

export function computeAvgRD(
	shelfId: ShelfId,
	shelfTitleIds: string[],
	ratings: ShelfTitleStats[],
	userStates: UserTitleState[]
): number {
	const shelvedTitleIds = new Set(
		userStates.filter((s) => s.state === 'shelved').map((s) => s.titleId)
	);

	const shelfRatings = ratings.filter(
		(r) => r.shelfId === shelfId && shelfTitleIds.includes(r.titleId) && shelvedTitleIds.has(r.titleId)
	);

	if (shelfRatings.length === 0) {
		return 350;
	}

	return shelfRatings.reduce((sum, r) => sum + r.rd, 0) / shelfRatings.length;
}

function computeComparisonsCount(shelfId: ShelfId, ratings: ShelfTitleStats[]): number {
	const shelfRatings = ratings.filter((r) => r.shelfId === shelfId);
	return shelfRatings.reduce((sum, r) => sum + r.matchesPlayed, 0) / 2;
}

function needsDiscovery(state: EngineState): boolean {
	const unratedCount = getUnratedTitleIds(state).length;
	const totalTitles = state.catalogTitleIds.length;

	if (totalTitles === 0) return false;

	const unratedRate = unratedCount / totalTitles;
	return unratedRate > DISCOVERY_NEED_THRESHOLD;
}

function computeNeedScore(
	shelfId: ShelfId,
	shelfTitleIds: string[],
	ratings: ShelfTitleStats[],
	userStates: UserTitleState[],
	greatestSessionCount: number
): ShelfNeedScore {
	const avgRD = computeAvgRD(shelfId, shelfTitleIds, ratings, userStates);
	const comparisonsCount = computeComparisonsCount(shelfId, ratings);

	let needScore = avgRD / 350;

	if (shelfId === 'greatest' && comparisonsCount < MIN_COMPARISONS_FOR_GREATEST_BOOST) {
		needScore += 0.5;
	}

	if (shelfId === 'greatest' && greatestSessionCount < 2) {
		needScore += 0.3;
	}

	return {
		shelfId,
		needScore,
		avgRD,
		comparisonsCount
	};
}

export function selectSessionShelf(
	state: EngineState,
	uiState: UIState,
	activeHomeShelf: ShelfId
): ShelfId {
	if (!isGreatestUnlocked(uiState)) {
		return 'favorites';
	}

	if (needsDiscovery(state)) {
		return activeHomeShelf;
	}

	const favoritesShelf = state.shelves.find((s) => s.id === 'favorites');
	const greatestShelf = state.shelves.find((s) => s.id === 'greatest');

	const favoritesTitleIds = favoritesShelf?.orderedTitleIds ?? [];
	const greatestTitleIds = greatestShelf?.orderedTitleIds ?? [];

	const favoritesNeed = computeNeedScore(
		'favorites',
		favoritesTitleIds,
		state.ratings,
		state.userStates,
		uiState.greatestSessionCount
	);

	const greatestNeed = computeNeedScore(
		'greatest',
		greatestTitleIds,
		state.ratings,
		state.userStates,
		uiState.greatestSessionCount
	);

	if (uiState.lastAutoSelectedShelf === 'greatest') {
		const significantlyHigher = greatestNeed.needScore > favoritesNeed.needScore * 1.5;
		if (!significantlyHigher) {
			return 'favorites';
		}
	}

	return greatestNeed.needScore > favoritesNeed.needScore ? 'greatest' : 'favorites';
}
