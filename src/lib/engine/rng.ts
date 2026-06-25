/**
 * Random Number Generator Interface
 * 
 * Abstracting randomness allows us to inject seeded generators for
 * deterministic testing of session composition and game logic.
 */

export interface RandomGenerator {
    /** Returns a floating-point number in [0, 1) */
    next(): number;

    /** Returns an integer in [min, max] inclusive */
    range(min: number, max: number): number;

    /** Returns a random ID string */
    id(): string;

    /** Shuffles an array in-place (Fisher-Yates) */
    shuffle<T>(array: T[]): T[];

    /** Pick a random element from an array */
    pick<T>(array: T[]): T | undefined;
}

/**
 * System RNG using Math.random()
 * Default implementation for production.
 */
export class SystemRNG implements RandomGenerator {
    next(): number {
        return Math.random();
    }

    range(min: number, max: number): number {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    id(): string {
        return Math.random().toString(36).substring(2, 15);
    }

    shuffle<T>(array: T[]): T[] {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
        return array;
    }

    pick<T>(array: T[]): T | undefined {
        if (array.length === 0) return undefined;
        return array[Math.floor(Math.random() * array.length)];
    }
}

/**
 * Seeded RNG (Mulberry32)
 * Deterministic implementation for testing.
 */
export class SeededRNG implements RandomGenerator {
    private state: number;

    constructor(seed: number) {
        this.state = seed;
    }

    next(): number {
        let t = (this.state += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    range(min: number, max: number): number {
        return Math.floor(this.next() * (max - min + 1)) + min;
    }

    id(): string {
        return this.next().toString(36).substring(2, 15);
    }

    shuffle<T>(array: T[]): T[] {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(this.next() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
        return array;
    }

    pick<T>(array: T[]): T | undefined {
        if (array.length === 0) return undefined;
        return array[Math.floor(this.next() * array.length)];
    }
}
