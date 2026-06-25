/**
 * Web Storage Adapter Tests
 *
 * Tests edge cases in localStorage persistence:
 * - Corrupted JSON recovery
 * - Missing keys
 * - Reset behavior
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WebStorageAdapter } from './web';

describe('WebStorageAdapter', () => {
	let adapter: WebStorageAdapter;
	let mockStorage: Map<string, string>;

	beforeEach(() => {
		mockStorage = new Map();

		// Mock localStorage
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => mockStorage.get(key) ?? null,
			setItem: (key: string, value: string) => mockStorage.set(key, value),
			removeItem: (key: string) => mockStorage.delete(key),
			clear: () => mockStorage.clear()
		});

		adapter = new WebStorageAdapter();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	describe('get', () => {
		it('returns null for missing key', async () => {
			const result = await adapter.get('nonexistent');
			expect(result).toBeNull();
		});

		it('parses valid JSON', async () => {
			mockStorage.set('test_key', JSON.stringify({ foo: 'bar' }));

			const result = await adapter.get<{ foo: string }>('test_key');
			expect(result).toEqual({ foo: 'bar' });
		});

		it('handles arrays', async () => {
			mockStorage.set('test_array', JSON.stringify([1, 2, 3]));

			const result = await adapter.get<number[]>('test_array');
			expect(result).toEqual([1, 2, 3]);
		});

		it('handles primitives', async () => {
			mockStorage.set('test_string', JSON.stringify('hello'));
			mockStorage.set('test_number', JSON.stringify(42));
			mockStorage.set('test_bool', JSON.stringify(true));

			expect(await adapter.get<string>('test_string')).toBe('hello');
			expect(await adapter.get<number>('test_number')).toBe(42);
			expect(await adapter.get<boolean>('test_bool')).toBe(true);
		});

		it('removes key and returns null for corrupted JSON', async () => {
			mockStorage.set('corrupted', 'not valid json {{{');

			const result = await adapter.get('corrupted');

			expect(result).toBeNull();
			expect(mockStorage.has('corrupted')).toBe(false);
		});

		it('removes key and returns null for truncated JSON', async () => {
			mockStorage.set('truncated', '{"foo": "bar"');

			const result = await adapter.get('truncated');

			expect(result).toBeNull();
			expect(mockStorage.has('truncated')).toBe(false);
		});

		it('handles empty string value', async () => {
			mockStorage.set('empty', '""');

			const result = await adapter.get<string>('empty');
			expect(result).toBe('');
		});

		it('handles null JSON value', async () => {
			mockStorage.set('null_value', 'null');

			const result = await adapter.get('null_value');
			expect(result).toBeNull();
		});
	});

	describe('set', () => {
		it('stores value as JSON', async () => {
			await adapter.set('key', { foo: 'bar' });

			const stored = mockStorage.get('key');
			expect(stored).toBe(JSON.stringify({ foo: 'bar' }));
		});

		it('stores arrays', async () => {
			await adapter.set('arr', [1, 2, 3]);

			const stored = mockStorage.get('arr');
			expect(stored).toBe('[1,2,3]');
		});

		it('overwrites existing value', async () => {
			await adapter.set('key', 'first');
			await adapter.set('key', 'second');

			const result = await adapter.get<string>('key');
			expect(result).toBe('second');
		});
	});

	describe('delete', () => {
		it('removes existing key', async () => {
			mockStorage.set('to_delete', '"value"');

			await adapter.delete('to_delete');

			expect(mockStorage.has('to_delete')).toBe(false);
		});

		it('handles deleting non-existent key', async () => {
			// Should not throw
			await adapter.delete('nonexistent');
			expect(mockStorage.has('nonexistent')).toBe(false);
		});
	});

	describe('reset', () => {
		it('removes canon keys', async () => {
			mockStorage.set('shelf_user_state', '"state"');
			mockStorage.set('shelf_shelves', '"shelves"');
			mockStorage.set('shelf_snapshots', '"snapshots"');

			await adapter.reset();

			expect(mockStorage.has('shelf_user_state')).toBe(false);
			expect(mockStorage.has('shelf_shelves')).toBe(false);
			expect(mockStorage.has('shelf_snapshots')).toBe(false);
		});

		it('preserves history key', async () => {
			mockStorage.set('shelf_history', '"history"');
			mockStorage.set('shelf_user_state', '"state"');

			await adapter.reset();

			expect(mockStorage.has('shelf_history')).toBe(true);
			expect(mockStorage.has('shelf_user_state')).toBe(false);
		});

		it('preserves non-canon keys', async () => {
			mockStorage.set('other_app_key', '"value"');
			mockStorage.set('shelf_user_state', '"state"');

			await adapter.reset();

			expect(mockStorage.has('other_app_key')).toBe(true);
		});
	});

	describe('fullReset', () => {
		it('removes canon keys including history', async () => {
			mockStorage.set('shelf_user_state', '"state"');
			mockStorage.set('shelf_history', '"history"');

			await adapter.fullReset();

			expect(mockStorage.has('shelf_user_state')).toBe(false);
			expect(mockStorage.has('shelf_history')).toBe(false);
		});

		it('preserves non-canon keys', async () => {
			mockStorage.set('other_app_key', '"value"');

			await adapter.fullReset();

			expect(mockStorage.has('other_app_key')).toBe(true);
		});
	});

	describe('export', () => {
		it('exports all canon keys as JSON', async () => {
			mockStorage.set('shelf_user_state', JSON.stringify([{ id: 1 }]));
			mockStorage.set('shelf_shelves', JSON.stringify([{ name: 'test' }]));

			const exported = await adapter.export();
			const parsed = JSON.parse(exported);

			expect(parsed.shelf_user_state).toEqual([{ id: 1 }]);
			expect(parsed.shelf_shelves).toEqual([{ name: 'test' }]);
		});

		it('excludes empty canon keys', async () => {
			mockStorage.set('shelf_user_state', JSON.stringify([{ id: 1 }]));
			// shelf_shelves not set

			const exported = await adapter.export();
			const parsed = JSON.parse(exported);

			expect(parsed.shelf_user_state).toBeDefined();
			expect(parsed.shelf_shelves).toBeUndefined();
		});

		it('produces valid JSON', async () => {
			mockStorage.set('shelf_user_state', JSON.stringify({ complex: { nested: true } }));

			const exported = await adapter.export();

			expect(() => JSON.parse(exported)).not.toThrow();
		});
	});

	describe('edge cases', () => {
		it('handles special characters in values', async () => {
			const special = { text: 'Hello "world" \n\t unicode: 你好' };
			await adapter.set('special', special);

			const result = await adapter.get<typeof special>('special');
			expect(result).toEqual(special);
		});

		it('handles large objects', async () => {
			const largeArray = Array.from({ length: 1000 }, (_, i) => ({
				id: i,
				name: `Item ${i}`,
				data: 'x'.repeat(100)
			}));

			await adapter.set('large', largeArray);

			const result = await adapter.get<typeof largeArray>('large');
			expect(result).toHaveLength(1000);
			expect(result![500].id).toBe(500);
		});

		it('handles deeply nested objects', async () => {
			const nested = {
				a: { b: { c: { d: { e: { f: 'deep' } } } } }
			};

			await adapter.set('nested', nested);

			const result = await adapter.get<typeof nested>('nested');
			expect(result?.a.b.c.d.e.f).toBe('deep');
		});

		it('recovers from partially corrupted storage', async () => {
			// One key valid, one corrupted
			mockStorage.set('shelf_user_state', JSON.stringify([{ id: 1 }]));
			mockStorage.set('shelf_shelves', 'corrupted{{{');

			// Valid key should still work
			const userState = await adapter.get('shelf_user_state');
			expect(userState).toEqual([{ id: 1 }]);

			// Corrupted key cleaned up
			const shelves = await adapter.get('shelf_shelves');
			expect(shelves).toBeNull();
			expect(mockStorage.has('shelf_shelves')).toBe(false);

			// Export should still work with remaining valid data
			const exported = await adapter.export();
			const parsed = JSON.parse(exported);
			expect(parsed.shelf_user_state).toEqual([{ id: 1 }]);
		});
	});
});
