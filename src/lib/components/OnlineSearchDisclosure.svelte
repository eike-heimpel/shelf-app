<script lang="ts">
	import { fade } from 'svelte/transition';

	interface Props {
		onAccept: () => void;
		onManualAdd: () => void;
	}

	let { onAccept, onManualAdd }: Props = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onManualAdd();
	}
</script>

<div
	class="fixed inset-0 z-[60] flex items-end justify-center sheet-backdrop"
	role="button"
	tabindex="-1"
	onclick={onManualAdd}
	onkeydown={handleKeydown}
	transition:fade={{ duration: 150 }}
>
	<div
		class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl"
		style="padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 1.5rem);"
		role="dialog"
		aria-modal="true"
		aria-labelledby="disclosure-title"
		tabindex="-1"
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => e.stopPropagation()}
	>
		<h2 id="disclosure-title" class="mb-3 text-lg font-semibold text-text">Online search</h2>

		<div class="space-y-3 text-sm text-muted mb-6">
			<p>
				Online search fetches results from our catalog service.
			</p>

			<p>
				We don't store your searches. Your shelf stays on this device.
			</p>
		</div>

		<div class="flex flex-col gap-2">
			<button
				onclick={onAccept}
				class="w-full rounded-xl bg-accent px-4 py-3 font-medium text-white transition-all hover:opacity-90 active:scale-[0.98]"
			>
				Search online
			</button>

			<button
				onclick={onManualAdd}
				class="w-full rounded-xl border border-border px-4 py-3 font-medium text-muted transition-all hover:bg-surface-alt active:scale-[0.98]"
			>
				Add manually
			</button>
		</div>
	</div>
</div>
