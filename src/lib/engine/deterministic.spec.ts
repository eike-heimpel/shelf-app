import { describe, it, expect } from 'vitest';
import { SeededRNG } from './rng';
import { composeSession } from './composer';
import type { EngineState } from './types';
import { generatePrompt, createContext } from './runner';

describe('Deterministic Engine', () => {
    // Minimal mock state
    const mockState: EngineState = {
        userStates: [],
        shelves: [{ id: 'favorites', orderedTitleIds: [], updatedAt: 0, name: 'Favorites' }],
        catalogTitleIds: Array.from({ length: 100 }, (_, i) => `title-${i}`),
        ratings: [],
        memory: { pairLastSeenAt: {}, recentTitlesQueue: {}, discoveryCooldownQueue: [], smoothedBadRate: 0.5 },
        catalog: new Map(),
        profile: { seenCounts: {}, unseenCounts: {}, shelfAddCounts: {}, shelfRejectCounts: {} }
    };

    // Populate catalog
    mockState.catalogTitleIds.forEach(id => {
        mockState.catalog.set(id, { id, name: id, year: 2000, genres: [], countries: [], popularity: 0.5, decade: '2000s', moods: [], externalIds: {} });
    });

    it('should generate identical session plans with same seed', () => {
        const seed = 12345;
        const rng1 = new SeededRNG(seed);
        const rng2 = new SeededRNG(seed);

        const plan1 = composeSession(mockState, rng1);
        const plan2 = composeSession(mockState, rng2);

        expect(plan1).toEqual(plan2);
    });

    it('should generate distinct prompt sequences with different seeds', () => {
        const rng1 = new SeededRNG(11111);
        const rng2 = new SeededRNG(22222);

        // Add shelved titles to enable random behaviors
        const stateWithShelved = { ...mockState, userStates: Array.from({ length: 20 }, (_, i) => ({ titleId: `title-${i}`, state: 'shelved' as const })) };

        const plan1 = composeSession(stateWithShelved, rng1);
        const ctx1 = createContext(plan1, rng1);

        const plan2 = composeSession(stateWithShelved, rng2);
        const ctx2 = createContext(plan2, rng2);

        // Even of plans are identical (high probability due to small phase size range),
        // the prompts generated should differ due to random selection
        const p1 = generatePrompt(stateWithShelved, ctx1);
        const p2 = generatePrompt(stateWithShelved, ctx2);

        expect(p1).not.toEqual(p2);
    });

    it('should generate identical prompt sequences with same seed', () => {
        const seed = 67890;
        const rng1 = new SeededRNG(seed);
        const plan1 = composeSession(mockState, rng1);
        const ctx1 = createContext(plan1, rng1);

        const rng2 = new SeededRNG(seed);
        const plan2 = composeSession(mockState, rng2);
        const ctx2 = createContext(plan2, rng2);

        const p1 = generatePrompt(mockState, ctx1);
        const p2 = generatePrompt(mockState, ctx2);

        expect(p1).toEqual(p2);
        expect(p1?.kind).toBe('discovery');
        if (p1 && p1.kind === 'discovery') {
            // Verify that title ID is identical (implies selection logic was deterministic)
            expect(p1.titleId).toBe((p2 as any).titleId);
        }
    });
});
