<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { toastStore } from '$lib/stores/toast';

	function handleUndo() {
		const current = $toastStore;
		if (current?.onUndo) {
			current.onUndo();
		}
		toastStore.dismiss();
	}
</script>

{#if $toastStore}
	<div
		class="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 transform"
		in:fly={{ y: 20, duration: 200 }}
		out:fade={{ duration: 150 }}
	>
		<div
			class="flex items-center gap-3 rounded-full bg-surface px-4 py-2 text-sm shadow-lg border border-border"
		>
			<span class="text-muted">{$toastStore.message}</span>
			{#if $toastStore.onUndo}
				<button
					onclick={handleUndo}
					class="font-medium text-text hover:text-accent transition-colors"
				>
					Undo
				</button>
			{/if}
		</div>
	</div>
{/if}
