import { createPersistedStore } from '$lib/storage';
import type { ShelfId } from '$lib/types';

export type DismissedItem = 'shelf-education-card' | 'second-shelf-prompt' | 'ab-helper' | 'greatest-ab-helper' | 'greatest-unlock-card';

export type UIState = {
	dismissed: DismissedItem[];
	abComparisonsCompletedCount: number;
	greatestAbComparisonsCount: number;
	greatestUnlockedAt: number | null;
	greatestUnlockDismissed: boolean;
	greatestSessionCount: number;
	favoritesSessionCount: number;
	lastAutoSelectedShelf: ShelfId | null;
	// Greatest visibility state (new modal flow)
	greatestEligible: boolean; // One-way latch: true once Favorites first reaches SETTLED
	greatestChoiceMade: boolean; // Whether user has made a choice about Greatest
	greatestHiddenByUser: boolean; // Whether user explicitly hid Greatest
	// Framing hints (one-time modals explaining A/B comparison approach)
	hasSeenFavoritesFrame: boolean;
	hasSeenGreatestFrame: boolean;
	// Discovery heavy mode hysteresis
	lastDiscoveryHeavy: boolean;
	// Catalog exhaustion notification
	catalogExhaustedNotificationShown: boolean;
	// Onboarding completion (set after user finishes multi-step onboarding)
	onboardingComplete: boolean;
};

const defaultUIState: UIState = {
	dismissed: [],
	abComparisonsCompletedCount: 0,
	greatestAbComparisonsCount: 0,
	greatestUnlockedAt: null,
	greatestUnlockDismissed: false,
	greatestSessionCount: 0,
	favoritesSessionCount: 0,
	lastAutoSelectedShelf: null,
	greatestEligible: false,
	greatestChoiceMade: false,
	greatestHiddenByUser: false,
	hasSeenFavoritesFrame: false,
	hasSeenGreatestFrame: false,
	lastDiscoveryHeavy: false,
	catalogExhaustedNotificationShown: false,
	onboardingComplete: false
};

export const uiStateStore = createPersistedStore<UIState>('shelf_ui_state', defaultUIState);

// Migration: if old decision rule fields exist, set hasSeenFrame flags
// This runs once on store initialization to migrate existing users
if (typeof window !== 'undefined') {
	const stored = localStorage.getItem('shelf_ui_state');
	if (stored) {
		try {
			const parsed = JSON.parse(stored);
			let needsMigration = false;

			// If old favoritesDecisionRule was set, user already saw the picker
			if (parsed.favoritesDecisionRule && !parsed.hasSeenFavoritesFrame) {
				parsed.hasSeenFavoritesFrame = true;
				needsMigration = true;
			}

			// If old greatestDecisionRule was set, user already saw the picker
			if (parsed.greatestDecisionRule && !parsed.hasSeenGreatestFrame) {
				parsed.hasSeenGreatestFrame = true;
				needsMigration = true;
			}

			// Clean up old fields
			if ('favoritesDecisionRule' in parsed || 'greatestDecisionRule' in parsed) {
				delete parsed.favoritesDecisionRule;
				delete parsed.greatestDecisionRule;
				needsMigration = true;
			}

			if (needsMigration) {
				localStorage.setItem('shelf_ui_state', JSON.stringify(parsed));
			}
		} catch {
			// Ignore parse errors
		}
	}
}

export function dismissItem(item: DismissedItem): void {
	uiStateStore.update((state) => ({
		...state,
		dismissed: [...state.dismissed, item]
	}));
}

export function isDismissed(dismissed: DismissedItem[], item: DismissedItem): boolean {
	return dismissed.includes(item);
}

export function incrementAbComparisonsCount(): void {
	uiStateStore.update((state) => ({
		...state,
		abComparisonsCompletedCount: state.abComparisonsCompletedCount + 1
	}));
}

export function incrementGreatestAbComparisonsCount(): void {
	uiStateStore.update((state) => ({
		...state,
		greatestAbComparisonsCount: state.greatestAbComparisonsCount + 1
	}));
}

export function setGreatestUnlocked(): void {
	uiStateStore.update((state) => {
		if (state.greatestUnlockedAt !== null) {
			return state;
		}
		return {
			...state,
			greatestUnlockedAt: Date.now()
		};
	});
}

export function dismissGreatestUnlock(): void {
	uiStateStore.update((state) => ({
		...state,
		greatestUnlockDismissed: true
	}));
}

export function incrementGreatestSessionCount(): void {
	uiStateStore.update((state) => ({
		...state,
		greatestSessionCount: state.greatestSessionCount + 1
	}));
}

export function incrementFavoritesSessionCount(): void {
	uiStateStore.update((state) => ({
		...state,
		favoritesSessionCount: state.favoritesSessionCount + 1
	}));
}

export function setLastAutoSelectedShelf(shelfId: ShelfId | null): void {
	uiStateStore.update((state) => ({
		...state,
		lastAutoSelectedShelf: shelfId
	}));
}

/**
 * Sets Greatest as eligible (one-way latch).
 * Called when Favorites first reaches SETTLED state.
 */
export function setGreatestEligible(): void {
	uiStateStore.update((state) => {
		if (state.greatestEligible) {
			return state;
		}
		return {
			...state,
			greatestEligible: true,
			greatestUnlockedAt: state.greatestUnlockedAt ?? Date.now()
		};
	});
}

/**
 * Enables Greatest shelf after user chooses "Try Greatest".
 * Sets choiceMade=true and hiddenByUser=false.
 */
export function enableGreatest(): void {
	uiStateStore.update((state) => ({
		...state,
		greatestChoiceMade: true,
		greatestHiddenByUser: false
	}));
}

/**
 * Hides Greatest shelf after user chooses "Not now" or disables in Settings.
 * Sets choiceMade=true and hiddenByUser=true.
 * Data is preserved, not deleted.
 */
export function hideGreatest(): void {
	uiStateStore.update((state) => ({
		...state,
		greatestChoiceMade: true,
		greatestHiddenByUser: true
	}));
}

/**
 * Returns whether Greatest should be visible in the UI.
 * Visible if: eligible AND not hidden by user.
 */
export function isGreatestVisible(state: UIState): boolean {
	return state.greatestEligible && !state.greatestHiddenByUser;
}

/**
 * Returns whether the Greatest unlock modal should be shown.
 * Shows if: eligible AND user hasn't made a choice yet.
 */
export function shouldShowGreatestModal(state: UIState): boolean {
	return state.greatestEligible && !state.greatestChoiceMade;
}

/**
 * Marks the Favorites framing hint as seen.
 */
export function markFavoritesFrameSeen(): void {
	uiStateStore.update((state) => ({ ...state, hasSeenFavoritesFrame: true }));
}

/**
 * Marks the Greatest framing hint as seen.
 */
export function markGreatestFrameSeen(): void {
	uiStateStore.update((state) => ({ ...state, hasSeenGreatestFrame: true }));
}

/**
 * Sets the lastDiscoveryHeavy state for hysteresis in discovery mode gating.
 */
export function setLastDiscoveryHeavy(value: boolean): void {
	uiStateStore.update((state) => ({ ...state, lastDiscoveryHeavy: value }));
}

/**
 * Marks onboarding as complete.
 * Called when user finishes the multi-step onboarding flow.
 */
export function markOnboardingComplete(): void {
	uiStateStore.update((state) => ({ ...state, onboardingComplete: true }));
}
