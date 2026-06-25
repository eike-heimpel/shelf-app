<script lang="ts">
	import { fade } from 'svelte/transition';

	interface Props {
		titleName: string;
		onconfirm: () => void;
		oncancel: () => void;
	}

	let { titleName, onconfirm, oncancel }: Props = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') oncancel();
	}
</script>

<div
	class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
	role="button"
	tabindex="-1"
	onclick={oncancel}
	onkeydown={handleKeydown}
	transition:fade={{ duration: 150 }}
>
	<div
		class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl"
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => e.stopPropagation()}
	>
		<h3 class="font-medium text-text mb-2">Remove from your shelves?</h3>
		<p class="text-sm text-muted mb-6">
			If you mark <span class="text-text">{titleName}</span> as unseen, it won't appear in comparisons or shelves until you mark it seen again.
		</p>
		<div class="flex gap-3">
			<button
				class="flex-1 rounded-lg border border-border bg-bg py-2.5 text-sm text-muted hover:text-text transition-colors"
				onclick={oncancel}
			>
				Cancel
			</button>
			<button
				class="flex-1 rounded-lg bg-accent py-2.5 text-sm text-bg font-medium hover:bg-opacity-90 active:scale-[0.98]"
				onclick={onconfirm}
			>
				Continue
			</button>
		</div>
	</div>
</div>
