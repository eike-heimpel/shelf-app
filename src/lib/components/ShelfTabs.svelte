<script lang="ts">
	import type { ShelfId } from '$lib/types';

	interface ShelfTab {
		id: ShelfId;
		name: string;
		isLocked: boolean;
	}

	interface Props {
		shelves: ShelfTab[];
		activeShelfId: ShelfId;
		onSelect: (id: ShelfId) => void;
		onLockedTap: (id: ShelfId) => void;
	}

	let { shelves, activeShelfId, onSelect, onLockedTap }: Props = $props();

	function handleTabClick(shelf: ShelfTab) {
		if (shelf.isLocked) {
			onLockedTap(shelf.id);
		} else {
			onSelect(shelf.id);
		}
	}
</script>

<div class="inline-flex gap-1 rounded-lg bg-surface/80 p-1">
	{#each shelves as shelf}
		<button
			class="flex items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm transition-colors {activeShelfId === shelf.id && !shelf.isLocked
				? 'bg-bg font-medium text-text shadow-sm'
				: shelf.isLocked
					? 'text-faint cursor-default'
					: 'text-muted hover:text-text'}"
			onclick={() => handleTabClick(shelf)}
		>
			{shelf.name}
			{#if shelf.isLocked}
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="1.5"
					stroke="currentColor"
					class="h-3.5 w-3.5"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
					/>
				</svg>
			{/if}
		</button>
	{/each}
</div>
