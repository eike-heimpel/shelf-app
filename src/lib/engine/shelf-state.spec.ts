import { describe, it, expect } from 'vitest';
import { computeShelfState } from './shelf-state';
import type { ShelfTitleStats, UserTitleState } from '../types';

function makeRating(titleId: string, rd: number, matchesPlayed = 5): ShelfTitleStats {
	return {
		shelfId: 'favorites',
		titleId,
		rating: 1500,
		rd,
		matchesPlayed,
		lastComparedAt: Date.now()
	};
}

function makeUserState(titleId: string, state: 'shelved' | 'rejected_seen' | 'rejected_unseen' | 'watchlist' = 'shelved'): UserTitleState {
	return { titleId, state };
}

describe('computeShelfState', () => {
	describe('forming state', () => {
		it('returns forming when shelf is empty', () => {
			const result = computeShelfState('favorites', [], [], []);
			expect(result).toBe('forming');
		});

		it('returns forming when seenCount < 12', () => {
			const titleIds = Array.from({ length: 10 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 200));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('forming');
		});

		it('returns forming when avgRD > 260 even with enough titles', () => {
			const titleIds = Array.from({ length: 15 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 300));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('forming');
		});

		it('only counts shelved titles, not rejected', () => {
			const titleIds = Array.from({ length: 15 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 200));
			const userStates = [
				...titleIds.slice(0, 5).map((id) => makeUserState(id, 'shelved')),
				...titleIds.slice(5).map((id) => makeUserState(id, 'rejected_unseen'))
			];

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('forming');
		});
	});

	describe('settling state', () => {
		it('returns settling when seenCount >= 12 and avgRD <= 260 but not settled', () => {
			const titleIds = Array.from({ length: 15 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 220));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('settling');
		});

		it('returns settling at boundary: exactly 12 seen, avgRD = 260', () => {
			const titleIds = Array.from({ length: 12 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 260));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('settling');
		});
	});

	describe('settled state', () => {
		it('returns settled when seenCount >= 20 and avgRD <= 160', () => {
			const titleIds = Array.from({ length: 25 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 120));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('settled');
		});

		it('returns settled at boundary: exactly 20 seen, avgRD = 160', () => {
			const titleIds = Array.from({ length: 20 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 160));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('settled');
		});

		it('returns settling (not settled) when seenCount >= 20 but avgRD > 160', () => {
			const titleIds = Array.from({ length: 25 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => makeRating(id, 200));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('settling');
		});
	});

	describe('edge cases', () => {
		it('ignores ratings for titles not in shelf', () => {
			const shelfTitleIds = ['title-0', 'title-1'];
			const ratings = [
				makeRating('title-0', 150),
				makeRating('title-1', 150),
				makeRating('title-other', 150) // not in shelf
			];
			const userStates = [
				makeUserState('title-0'),
				makeUserState('title-1'),
				makeUserState('title-other')
			];

			const result = computeShelfState('favorites', shelfTitleIds, ratings, userStates);
			expect(result).toBe('forming'); // only 2 titles
		});

		it('ignores ratings for wrong shelf', () => {
			const titleIds = Array.from({ length: 15 }, (_, i) => `title-${i}`);
			const ratings = titleIds.map((id) => ({
				...makeRating(id, 150),
				shelfId: 'greatest' // different shelf
			}));
			const userStates = titleIds.map((id) => makeUserState(id));

			const result = computeShelfState('favorites', titleIds, ratings, userStates);
			expect(result).toBe('forming'); // no matching ratings
		});
	});
});
