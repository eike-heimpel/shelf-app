/**
 * Session Engine
 *
 * Pure logic for session management. No store dependencies.
 * See docs/engine.md for architecture.
 */

// Types
export type {
	EngineState,
	StateDelta,
	BlockConfig,
	BlockType,
	PlannedBlock,
	SessionPlan,
	SessionContext,
	DiscoveryPrompt,
	DiscoveryResult,
	ABPrompt,
	ABResult
} from './types';

export { emptyDelta, getShelvedTitleIds, getUnratedTitleIds, buildCatalogMap } from './types';

// Composer
export { composeSession, computeSessionLength, type ComposeSessionOptions } from './composer';

// Greatest unlock
export { isGreatestUnlocked, checkUnlockCondition } from './greatest-unlock';

// Session selector
export { selectSessionShelf, type ShelfNeedScore } from './session-selector';

// Runner
export {
	createContext,
	generatePrompt,
	applyResult,
	isComplete,
	canUndo,
	createSnapshot,
	applyDeltaToState
} from './runner';

// RNG
export { SystemRNG, SeededRNG, type RandomGenerator } from './rng';

// Features (profile update algorithm)
export { extractFeatures, computeProfileDelta, applyProfileDelta, computeAbWinnerDelta, AB_WINNER_WEIGHT } from './features';
