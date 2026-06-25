import type { ShelfState } from '../types';
import type { UIState } from '../stores/ui';

export function isGreatestUnlocked(uiState: UIState): boolean {
	return uiState.greatestUnlockedAt !== null;
}

export function checkUnlockCondition(favoritesState: ShelfState): boolean {
	return favoritesState === 'settled';
}
