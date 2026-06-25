import type { ShelfId, ShelfState, ShelfTitleStats, UserTitleState } from '../types';

const FORMING_MIN_SHELVED = 12;
const SETTLING_MAX_RD = 260;
const SETTLED_MIN_SHELVED = 20;
const SETTLED_MAX_RD = 160;

export function computeShelfState(
	shelfId: ShelfId,
	shelfTitleIds: string[],
	ratings: ShelfTitleStats[],
	userStates: UserTitleState[]
): ShelfState {
	const shelvedTitleIds = new Set(
		userStates.filter((s) => s.state === 'shelved').map((s) => s.titleId)
	);

	const shelfRatings = ratings.filter(
		(r) => r.shelfId === shelfId && shelfTitleIds.includes(r.titleId) && shelvedTitleIds.has(r.titleId)
	);

	const shelvedCount = shelfRatings.length;

	if (shelvedCount === 0) {
		return 'forming';
	}

	const avgRD = shelfRatings.reduce((sum, r) => sum + r.rd, 0) / shelvedCount;

	if (shelvedCount < FORMING_MIN_SHELVED || avgRD > SETTLING_MAX_RD) {
		return 'forming';
	}

	if (shelvedCount >= SETTLED_MIN_SHELVED && avgRD <= SETTLED_MAX_RD) {
		return 'settled';
	}

	return 'settling';
}
