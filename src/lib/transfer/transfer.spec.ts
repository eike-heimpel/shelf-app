import { describe, it, expect, beforeEach, vi } from 'vitest';
import { validateExportSchema } from './validate';
import { transformToInternalState } from './import';
import { migrate, CURRENT_SCHEMA_VERSION } from './migrate';
import type { ExportSchema } from './types';

// Mock localStorage for device.ts
const localStorageMock = (() => {
	let store: Record<string, string> = {};
	return {
		getItem: (key: string) => store[key] ?? null,
		setItem: (key: string, value: string) => { store[key] = value; },
		removeItem: (key: string) => { delete store[key]; },
		clear: () => { store = {}; }
	};
})();

vi.stubGlobal('localStorage', localStorageMock);

function makeValidExport(overrides?: Partial<ExportSchema>): ExportSchema {
	return {
		schemaVersion: 1,
		exportedAt: '2025-12-13T12:00:00.000Z',
		app: {
			name: 'Shelf',
			appVersion: '0.1.0'
		},
		device: {
			localDeviceId: 'test-device-id'
		},
		catalog: {
			source: 'bundled'
		},
		titles: [
			{
				titleKey: 'title-1',
				externalIds: { tmdb: 550 },
				fallback: { name: 'Fight Club', year: 1999 },
				user: { seenState: 'seen', firstSeenAt: '2025-01-01T00:00:00.000Z', lastFogTouchedAt: '2025-01-01T00:00:00.000Z' }
			},
			{
				titleKey: 'title-2',
				externalIds: {},
				fallback: { name: 'The Matrix', year: 1999 },
				user: { seenState: 'seen', firstSeenAt: '2025-01-02T00:00:00.000Z', lastFogTouchedAt: '2025-01-02T00:00:00.000Z' }
			}
		],
		shelves: [
			{
				shelfId: 'favorites',
				label: 'Favorites',
				order: ['title-1', 'title-2'],
				stats: { comparisonsCount: 1, lastUpdatedAt: '2025-01-03T00:00:00.000Z' },
				items: [
					{ titleKey: 'title-1', rating: 1550, rd: 300, matchesPlayed: 1, lastComparedAt: '2025-01-03T00:00:00.000Z', activatedAt: null },
					{ titleKey: 'title-2', rating: 1450, rd: 300, matchesPlayed: 1, lastComparedAt: '2025-01-03T00:00:00.000Z', activatedAt: null }
				]
			}
		],
		events: [
			{ eventId: 'evt-1', type: 'fog', ts: '2025-01-01T00:00:00.000Z', titleKey: 'title-1', result: 'seen' },
			{ eventId: 'evt-2', type: 'fog', ts: '2025-01-02T00:00:00.000Z', titleKey: 'title-2', result: 'seen' },
			{ eventId: 'evt-3', type: 'compare', ts: '2025-01-03T00:00:00.000Z', shelfId: 'favorites', left: 'title-1', right: 'title-2', winner: 'left' }
		],
		...overrides
	};
}

describe('validateExportSchema', () => {
	describe('structure validation', () => {
		it('accepts valid export data', () => {
			const data = makeValidExport();
			const result = validateExportSchema(data);
			expect(result.valid).toBe(true);
			expect(result.errors).toHaveLength(0);
		});

		it('rejects non-object root', () => {
			const result = validateExportSchema('not an object');
			expect(result.valid).toBe(false);
			expect(result.errors).toContain('Root must be an object');
		});

		it('rejects missing schema version', () => {
			const data = makeValidExport();
			delete (data as unknown as Record<string, unknown>).schemaVersion;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors[0]).toContain('schema version');
		});

		it('rejects unsupported schema version', () => {
			const data = makeValidExport({ schemaVersion: 99 as unknown as 1 });
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors[0]).toContain('99');
		});

		it('accepts legacy MyTop10 app name for backward compatibility', () => {
			const data = makeValidExport();
			(data.app as { name: string }).name = 'MyTop10';
			const result = validateExportSchema(data);
			expect(result.valid).toBe(true);
		});

		it('rejects missing titles array', () => {
			const data = makeValidExport();
			delete (data as unknown as Record<string, unknown>).titles;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors).toContain('titles must be an array');
		});

		it('rejects missing shelves array', () => {
			const data = makeValidExport();
			delete (data as unknown as Record<string, unknown>).shelves;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors).toContain('shelves must be an array');
		});

		it('rejects missing events array', () => {
			const data = makeValidExport();
			delete (data as unknown as Record<string, unknown>).events;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors).toContain('events must be an array');
		});
	});

	describe('title validation', () => {
		it('rejects titles missing titleKey', () => {
			const data = makeValidExport();
			delete (data.titles[0] as unknown as Record<string, unknown>).titleKey;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('titleKey'))).toBe(true);
		});

		it('rejects titles missing fallback.name', () => {
			const data = makeValidExport();
			delete (data.titles[0].fallback as Record<string, unknown>).name;
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('fallback.name'))).toBe(true);
		});
	});

	describe('referential integrity', () => {
		it('rejects shelf items referencing missing titles', () => {
			const data = makeValidExport();
			data.shelves[0].items[0].titleKey = 'nonexistent-title';
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('nonexistent-title'))).toBe(true);
		});

		it('rejects shelf order referencing missing titles', () => {
			const data = makeValidExport();
			data.shelves[0].order = ['nonexistent-title'];
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('nonexistent-title'))).toBe(true);
		});

		it('rejects fog events referencing missing titles', () => {
			const data = makeValidExport();
			(data.events[0] as { titleKey: string }).titleKey = 'nonexistent-title';
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('nonexistent-title'))).toBe(true);
		});

		it('rejects compare events referencing missing titles', () => {
			const data = makeValidExport();
			(data.events[2] as { left: string }).left = 'nonexistent-title';
			const result = validateExportSchema(data);
			expect(result.valid).toBe(false);
			expect(result.errors.some((e) => e.includes('nonexistent-title'))).toBe(true);
		});
	});

	describe('forward compatibility', () => {
		it('ignores unknown extra fields', () => {
			const data = makeValidExport();
			(data as unknown as Record<string, unknown>).unknownField = 'should be ignored';
			(data.titles[0] as unknown as Record<string, unknown>).unknownField = 'should be ignored';
			const result = validateExportSchema(data);
			expect(result.valid).toBe(true);
		});
	});

	describe('empty state', () => {
		it('accepts empty titles, shelves, and events arrays', () => {
			const data = makeValidExport({
				titles: [],
				shelves: [],
				events: []
			});
			const result = validateExportSchema(data);
			expect(result.valid).toBe(true);
		});
	});
});

describe('transformToInternalState', () => {
	it('transforms titles to custom titles for non-catalog IDs', () => {
		const data = makeValidExport();
		// title-1 and title-2 are not in catalog (mov_XXX format), so they become custom titles
		const state = transformToInternalState(data);
		expect(state.customTitles).toHaveLength(2);
		expect(state.customTitles[0]).toEqual({
			id: 'title-1',
			name: 'Fight Club',
			year: 1999,
			externalIds: { tmdb: 550 }
		});
	});

	it('transforms user states', () => {
		const data = makeValidExport();
		const state = transformToInternalState(data);
		expect(state.userStates).toHaveLength(2);
		expect(state.userStates[0].titleId).toBe('title-1');
		// Export 'seen' maps to internal 'shelved'
		expect(state.userStates[0].state).toBe('shelved');
	});

	it('transforms shelves', () => {
		const data = makeValidExport();
		const state = transformToInternalState(data);
		expect(state.shelves).toHaveLength(1);
		expect(state.shelves[0].id).toBe('favorites');
		expect(state.shelves[0].name).toBe('Favorites');
		expect(state.shelves[0].orderedTitleIds).toEqual(['title-1', 'title-2']);
	});

	it('transforms ratings', () => {
		const data = makeValidExport();
		const state = transformToInternalState(data);
		expect(state.ratings).toHaveLength(2);
		expect(state.ratings[0].titleId).toBe('title-1');
		expect(state.ratings[0].rating).toBe(1550);
		expect(state.ratings[0].rd).toBe(300);
	});

	it('transforms fog events to discovery history', () => {
		const data = makeValidExport();
		const state = transformToInternalState(data);
		const discoveryEvents = state.history.filter((e) => e.kind === 'discovery');
		expect(discoveryEvents).toHaveLength(2);
		// 'seen' in export format maps to 'shelved' internally
		expect(discoveryEvents[0]).toEqual({
			kind: 'discovery',
			titleId: 'title-1',
			outcome: 'shelved',
			timestamp: new Date('2025-01-01T00:00:00.000Z').getTime()
		});
	});

	it('transforms compare events to history with winnerId/loserId', () => {
		const data = makeValidExport();
		const state = transformToInternalState(data);
		const compareEvents = state.history.filter((e) => e.kind === 'compare');
		expect(compareEvents).toHaveLength(1);
		expect(compareEvents[0]).toEqual({
			kind: 'compare',
			winnerId: 'title-1',
			loserId: 'title-2',
			shelfId: 'favorites',
			timestamp: new Date('2025-01-03T00:00:00.000Z').getTime()
		});
	});

	it('handles compare event with winner=right correctly', () => {
		const data = makeValidExport();
		// Modify the compare event so winner is right
		(data.events[2] as { winner: string }).winner = 'right';
		const state = transformToInternalState(data);
		const compareEvents = state.history.filter((e) => e.kind === 'compare');
		expect(compareEvents[0]).toEqual({
			kind: 'compare',
			winnerId: 'title-2',
			loserId: 'title-1',
			shelfId: 'favorites',
			timestamp: new Date('2025-01-03T00:00:00.000Z').getTime()
		});
	});

	it('filters out unrated titles from user states', () => {
		const data = makeValidExport();
		data.titles.push({
			titleKey: 'title-3',
			externalIds: {},
			fallback: { name: 'Unrated Movie', year: 2020 },
			user: { seenState: 'unrated', firstSeenAt: null, lastFogTouchedAt: null }
		});
		const state = transformToInternalState(data);
		expect(state.userStates.find((s) => s.titleId === 'title-3')).toBeUndefined();
	});
});

describe('migrate', () => {
	it('passes through current version data unchanged', () => {
		const data = makeValidExport();
		const result = migrate(data);
		expect(result.migrated).toBe(false);
		expect(result.fromVersion).toBe(CURRENT_SCHEMA_VERSION);
		expect(result.data).toEqual(data);
	});

	it('throws on non-object input', () => {
		expect(() => migrate('not an object')).toThrow('root must be an object');
		expect(() => migrate(null)).toThrow('root must be an object');
		expect(() => migrate([])).toThrow('root must be an object');
	});

	it('throws on future schema versions', () => {
		const data = makeValidExport({ schemaVersion: 999 as 1 });
		expect(() => migrate(data)).toThrow('newer app version');
		expect(() => migrate(data)).toThrow('v999');
	});

	it('defaults missing schemaVersion to 1', () => {
		const data = makeValidExport();
		delete (data as unknown as Record<string, unknown>).schemaVersion;
		const result = migrate(data);
		expect(result.fromVersion).toBe(1);
		expect(result.migrated).toBe(false);
	});
});

describe('validateExportSchema with migrations', () => {
	it('accepts current schema version', () => {
		const data = makeValidExport();
		const result = validateExportSchema(data);
		expect(result.valid).toBe(true);
	});

	it('rejects future schema versions with helpful message', () => {
		const data = makeValidExport({ schemaVersion: 999 as 1 });
		const result = validateExportSchema(data);
		expect(result.valid).toBe(false);
		expect(result.errors[0]).toContain('newer app version');
		expect(result.errors[0]).toContain('v999');
	});

	it('rejects invalid schema version types', () => {
		const data = makeValidExport();
		(data as unknown as Record<string, unknown>).schemaVersion = 'invalid';
		const result = validateExportSchema(data);
		expect(result.valid).toBe(false);
		expect(result.errors[0]).toContain('Invalid schema version');
	});
});

describe('note validation', () => {
	it('accepts valid string note', () => {
		const data = makeValidExport();
		data.titles[0].user.note = 'A great movie';
		const result = validateExportSchema(data);
		expect(result.valid).toBe(true);
	});

	it('accepts null note', () => {
		const data = makeValidExport();
		data.titles[0].user.note = null;
		const result = validateExportSchema(data);
		expect(result.valid).toBe(true);
	});

	it('accepts missing note field', () => {
		const data = makeValidExport();
		// note is not set at all
		const result = validateExportSchema(data);
		expect(result.valid).toBe(true);
	});

	it('rejects non-string note value', () => {
		const data = makeValidExport();
		(data.titles[0].user as unknown as Record<string, unknown>).note = 123;
		const result = validateExportSchema(data);
		expect(result.valid).toBe(false);
		expect(result.errors.some((e) => e.includes('note must be a string or null'))).toBe(true);
	});
});

describe('note transformation', () => {
	it('transforms note from export to user state', () => {
		const data = makeValidExport();
		data.titles[0].user.note = 'Incredible twist ending';
		data.titles[0].user.noteUpdatedAt = '2025-01-05T12:00:00.000Z';
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBe('Incredible twist ending');
		expect(userState?.noteUpdatedAt).toBe(new Date('2025-01-05T12:00:00.000Z').getTime());
	});

	it('normalizes note by trimming whitespace', () => {
		const data = makeValidExport();
		data.titles[0].user.note = '  Extra spaces  ';
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBe('Extra spaces');
	});

	it('normalizes note by replacing newlines with spaces', () => {
		const data = makeValidExport();
		data.titles[0].user.note = 'Line one\nLine two';
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBe('Line one Line two');
	});

	it('normalizes empty note to null', () => {
		const data = makeValidExport();
		data.titles[0].user.note = '   ';
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBeNull();
	});

	it('truncates note to 240 characters', () => {
		const data = makeValidExport();
		data.titles[0].user.note = 'A'.repeat(300);
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note?.length).toBe(240);
	});

	it('handles null note', () => {
		const data = makeValidExport();
		data.titles[0].user.note = null;
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBeNull();
	});

	it('handles missing note field', () => {
		const data = makeValidExport();
		// note is not set
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-1');
		expect(userState?.note).toBeNull();
	});

	it('includes title with only note (unrated, no watchlist)', () => {
		const data = makeValidExport();
		data.titles.push({
			titleKey: 'title-with-note-only',
			externalIds: {},
			fallback: { name: 'Movie with note', year: 2020 },
			user: { seenState: 'unrated', firstSeenAt: null, lastFogTouchedAt: null, note: 'Want to remember this' }
		});
		const state = transformToInternalState(data);
		const userState = state.userStates.find((s) => s.titleId === 'title-with-note-only');
		expect(userState).toBeDefined();
		expect(userState?.note).toBe('Want to remember this');
	});
});
