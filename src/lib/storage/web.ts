import type { StorageAdapter } from './types';

const CANON_KEYS = [
	'shelf_user_state',
	'shelf_shelves',
	'shelf_snapshots',
	'shelf_custom_titles',
	'shelf_ratings',
	'shelf_memory',
	'shelf_user_profile',
	'shelf_ui_state'
];

// History is append-only and survives reset
const HISTORY_KEY = 'shelf_history';

export class WebStorageAdapter implements StorageAdapter {
	async get<T>(key: string): Promise<T | null> {
		const value = localStorage.getItem(key);
		if (value === null) return null;
		try {
			return JSON.parse(value) as T;
		} catch {
			localStorage.removeItem(key);
			return null;
		}
	}

	async set<T>(key: string, value: T): Promise<void> {
		localStorage.setItem(key, JSON.stringify(value));
	}

	async delete(key: string): Promise<void> {
		localStorage.removeItem(key);
	}

	async reset(): Promise<void> {
		for (const key of CANON_KEYS) {
			localStorage.removeItem(key);
		}
	}

	async fullReset(): Promise<void> {
		for (const key of CANON_KEYS) {
			localStorage.removeItem(key);
		}
		localStorage.removeItem(HISTORY_KEY);
	}

	async export(): Promise<string> {
		const canon: Record<string, unknown> = {};
		for (const key of CANON_KEYS) {
			const value = localStorage.getItem(key);
			if (value) {
				canon[key] = JSON.parse(value);
			}
		}
		return JSON.stringify(canon, null, 2);
	}
}
