/**
 * Toast Store
 *
 * Unified toast system with optional undo support.
 * Only one toast at a time - new toasts replace existing ones.
 */

import { writable } from 'svelte/store';

export type ToastData = {
	message: string;
	onUndo?: () => void;
	duration?: number;
};

type ToastState = ToastData | null;

const { subscribe, set } = writable<ToastState>(null);

let timeoutId: ReturnType<typeof setTimeout> | null = null;

function clearExistingTimeout() {
	if (timeoutId) {
		clearTimeout(timeoutId);
		timeoutId = null;
	}
}

export const toastStore = {
	subscribe,

	show(data: ToastData) {
		clearExistingTimeout();

		const duration = data.duration ?? (data.onUndo ? 5000 : 2500);

		set(data);

		timeoutId = setTimeout(() => {
			set(null);
			timeoutId = null;
		}, duration);
	},

	dismiss() {
		clearExistingTimeout();
		set(null);
	}
};
