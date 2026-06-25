/**
 * Session Runner
 *
 * Executes blocks and produces prompts/deltas.
 * Pure functions, no store dependencies.
 */

import createDebug from 'debug';
import type { Prompt, Result, Snapshot, ShelfId } from '$lib/types';
import type {
	EngineState,
	SessionPlan,
	SessionContext,
	StateDelta,
	PlannedBlock,
	DiscoveryPrompt,
	DiscoveryResult,
	ABPrompt,
	ABResult
} from './types';
import { emptyDelta } from './types';
import * as discovery from './blocks/discovery';
import * as ab from './blocks/ab';
import type { RandomGenerator } from './rng';
import { updateStatsInArray } from './glicko';
import {
	recordPairSeen,
	recordTitleFatigue,
	recordDiscoveryCleared
} from '$lib/stores/memory';
import { applyProfileDelta } from './features';

const debug = createDebug('shelf:runner');

/**
 * Create a new session context from a plan.
 */
export function createContext(plan: SessionPlan, rng: RandomGenerator): SessionContext {
	return {
		plan,
		currentIndex: 0,
		results: [],
		deltas: [],
		rng
	};
}

/**
 * Generate the next prompt for a session.
 *
 * @param state Current engine state
 * @param context Session context
 * @returns Prompt or null if session is complete
 */
export function generatePrompt(state: EngineState, context: SessionContext): Prompt | null {
	if (context.currentIndex >= context.plan.blocks.length) {
		debug('session complete: %d blocks processed', context.currentIndex);
		return null;
	}

	const { bootstrapThreshold } = context.plan;
	let blockIndex = context.currentIndex;
	let block = context.plan.blocks[blockIndex];

	// Bootstrap mode: skip remaining discovery blocks once threshold is reached
	if (bootstrapThreshold !== undefined) {
		const shelvedCount = state.userStates.filter((s) => s.state === 'shelved').length;

		if (block.type === 'discovery' && shelvedCount >= bootstrapThreshold) {
			debug(
				'bootstrap skip: shelvedCount=%d >= threshold=%d, skipping to A/B',
				shelvedCount,
				bootstrapThreshold
			);
			// Skip to first A/B block
			while (blockIndex < context.plan.blocks.length && context.plan.blocks[blockIndex].type === 'discovery') {
				blockIndex++;
			}
			if (blockIndex >= context.plan.blocks.length) {
				return null;
			}
			context.currentIndex = blockIndex;
			block = context.plan.blocks[blockIndex];
		} else if (block.type === 'ab' && shelvedCount < bootstrapThreshold) {
			// Can't do A/B yet, but we've exhausted discovery blocks - end session
			debug(
				'bootstrap incomplete: shelvedCount=%d < threshold=%d, ending session',
				shelvedCount,
				bootstrapThreshold
			);
			return null;
		}
	}

	debug(
		'generating prompt: blockIndex=%d/%d, blockType=%s',
		context.currentIndex,
		context.plan.blocks.length,
		block.type
	);

	// Generate prompt based on block type
	switch (block.type) {
		case 'discovery':
			return discovery.generate(state, block.config, context.rng);
		case 'ab':
			// Pass prompt index for Greatest exploration (every 5th prompt)
			return ab.generate(state, block.config, context.rng, context.currentIndex);
		default:
			return null;
	}
}

/**
 * Apply a result and advance the session.
 *
 * @param state Current engine state
 * @param context Session context (mutated)
 * @param prompt The prompt that was answered
 * @param result User's response
 * @returns StateDelta to apply to stores
 */
export function applyResult(
	state: EngineState,
	context: SessionContext,
	prompt: Prompt,
	result: Result
): StateDelta {
	const block = context.plan.blocks[context.currentIndex];

	let delta: StateDelta;

	switch (block.type) {
		case 'discovery':
			delta = discovery.apply(state, prompt as DiscoveryPrompt, result as DiscoveryResult);
			break;
		case 'ab':
			delta = ab.apply(state, prompt as ABPrompt, result as ABResult);
			break;
		default:
			delta = emptyDelta();
	}

	debug(
		'applying result: blockType=%s, userStateChanges=%d, shelfChanges=%d',
		block.type,
		delta.userStateChanges.length,
		delta.shelfChanges.length
	);

	// Record result and delta
	context.results.push(result);
	context.deltas.push(delta);
	context.currentIndex++;

	return delta;
}

/**
 * Check if session is complete.
 */
export function isComplete(context: SessionContext): boolean {
	return context.currentIndex >= context.plan.blocks.length;
}

/**
 * Check if undo is possible (at least one result submitted).
 */
export function canUndo(context: SessionContext): boolean {
	return context.currentIndex > 0;
}

/**
 * Create a snapshot from session results.
 *
 * @param sessionId ID of the session
 * @param shelfId ID of the target shelf for this session
 * @param context Completed session context
 * @param initialShelves Shelf state at session start
 * @param finalShelves Shelf state at session end
 * @returns Snapshot summarizing what changed
 */
export function createSnapshot(
	sessionId: string,
	shelfId: ShelfId,
	context: SessionContext,
	initialShelves: Array<{ id: string; orderedTitleIds: string[] }>,
	finalShelves: Array<{ id: string; orderedTitleIds: string[] }>
): Snapshot {
	const newTitleIds: string[] = [];
	let discoveryCount = 0;
	let comparisonsCount = 0;

	for (const result of context.results) {
		if (result.kind === 'discovery') {
			discoveryCount++;
			if (result.outcome === 'shelved') {
				newTitleIds.push(result.titleId);
			}
		} else if (result.kind === 'compare') {
			comparisonsCount++;
		}
	}

	const moved: { titleId: string; from: number; to: number }[] = [];

	for (const finalShelf of finalShelves) {
		const initialShelf = initialShelves.find((s) => s.id === finalShelf.id);
		if (!initialShelf) continue;

		const initialPositions = new Map(
			initialShelf.orderedTitleIds.map((id, idx) => [id, idx])
		);

		for (let toIdx = 0; toIdx < finalShelf.orderedTitleIds.length; toIdx++) {
			const titleId = finalShelf.orderedTitleIds[toIdx];
			const fromIdx = initialPositions.get(titleId);

			if (fromIdx !== undefined && fromIdx !== toIdx) {
				moved.push({ titleId, from: fromIdx, to: toIdx });
			}
		}
	}

	// Compute notable shifts for the target shelf
	const initialTargetShelf = initialShelves.find((s) => s.id === shelfId);
	const finalTargetShelf = finalShelves.find((s) => s.id === shelfId);

	let top1Before: string | undefined;
	let top1After: string | undefined;
	let enteredTop10: string[] | undefined;

	if (initialTargetShelf && finalTargetShelf) {
		top1Before = initialTargetShelf.orderedTitleIds[0];
		top1After = finalTargetShelf.orderedTitleIds[0];

		const top10Before = new Set(initialTargetShelf.orderedTitleIds.slice(0, 10));
		const top10After = new Set(finalTargetShelf.orderedTitleIds.slice(0, 10));

		const entered = [...top10After].filter((id) => !top10Before.has(id));
		if (entered.length > 0) {
			enteredTop10 = entered;
		}
	}

	return {
		sessionId,
		shelfId,
		createdAt: Date.now(),
		newTitleIds,
		moved,
		discoveryCount,
		comparisonsCount,
		top1Before,
		top1After,
		enteredTop10
	};
}

/**
 * Apply a state delta to engine state (for chaining within session).
 * Returns new state, does not mutate input.
 */
export function applyDeltaToState(state: EngineState, delta: StateDelta): EngineState {
	let newUserStates = [...state.userStates];
	let newShelves = [...state.shelves];
	let newRatings = [...state.ratings];
	let newMemory = { ...state.memory };
	let newProfile = state.profile;

	// Apply user state changes
	for (const change of delta.userStateChanges) {
		const idx = newUserStates.findIndex((s) => s.titleId === change.titleId);
		if (idx >= 0) {
			newUserStates[idx] = change;
		} else {
			newUserStates.push(change);
		}
	}

	// Apply shelf changes
	for (const change of delta.shelfChanges) {
		const idx = newShelves.findIndex((s) => s.id === change.shelfId);
		if (idx >= 0) {
			newShelves[idx] = {
				...newShelves[idx],
				orderedTitleIds: change.orderedTitleIds,
				updatedAt: Date.now()
			};
		}
	}

	// Apply rating changes
	if (delta.ratingChanges) {
		for (const change of delta.ratingChanges) {
			newRatings = updateStatsInArray(newRatings, change);
		}
	}

	// Apply memory changes
	if (delta.memoryChanges) {
		const now = Date.now();

		if (delta.memoryChanges.pairSeen) {
			const { shelfId, idA, idB } = delta.memoryChanges.pairSeen;
			newMemory = recordPairSeen(newMemory, shelfId, idA, idB, now);
		}

		if (delta.memoryChanges.titleFatigue) {
			for (const { shelfId, titleId } of delta.memoryChanges.titleFatigue) {
				newMemory = recordTitleFatigue(newMemory, shelfId, titleId);
			}
		}

		if (delta.memoryChanges.discoveryCleared) {
			newMemory = recordDiscoveryCleared(newMemory, delta.memoryChanges.discoveryCleared);
		}
	}

	// Apply profile delta
	if (delta.profileDelta) {
		newProfile = applyProfileDelta(newProfile, delta.profileDelta);
	}

	return {
		...state,
		userStates: newUserStates,
		shelves: newShelves,
		ratings: newRatings,
		memory: newMemory,
		profile: newProfile
	};
}
