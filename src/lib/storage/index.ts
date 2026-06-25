import { writable } from 'svelte/store';
import { browser } from '$app/environment';
import type { StorageAdapter } from './types';
import { WebStorageAdapter } from './web';

export type { StorageAdapter } from './types';

export const storage: StorageAdapter = new WebStorageAdapter();

export function createPersistedStore<T>(key: string, initial: T) {
	const store = writable<T>(initial);

	if (browser) {
		storage.get<T>(key).then((value) => {
			if (value !== null) {
				store.set(value);
			}
		});
	}

	store.subscribe((value) => {
		if (browser) {
			storage.set(key, value);
		}
	});

	return store;
}
