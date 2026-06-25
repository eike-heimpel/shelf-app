<script lang="ts">
	import { fade } from 'svelte/transition';

	interface Props {
		onDismiss: () => void;
		onLearnMore?: () => void;
	}

	let { onDismiss, onLearnMore }: Props = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onDismiss();
	}
</script>

<div
	class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
	role="button"
	tabindex="-1"
	onclick={onDismiss}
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
		<h3 class="text-lg font-medium text-text">One lens isn't the whole truth.</h3>
		<p class="mt-3 text-sm text-muted leading-relaxed">
			Favorites is what you love. Later you'll unlock Greatest: a second lens for what you most respect.
		</p>
		<div class="flex items-center justify-between pt-5">
			<button
				onclick={onDismiss}
				class="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-opacity-90 active:scale-[0.98]"
			>
				Got it
			</button>
			{#if onLearnMore}
				<button
					onclick={onLearnMore}
					class="text-sm font-medium text-muted hover:text-text"
				>
					Learn more
				</button>
			{/if}
		</div>
	</div>
</div>
