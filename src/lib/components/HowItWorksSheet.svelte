<script lang="ts">
	import { fade } from 'svelte/transition';

	interface Props {
		onclose: () => void;
	}

	let { onclose }: Props = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}
</script>

<div
	class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
	role="button"
	tabindex="-1"
	onclick={onclose}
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
		<h3 class="font-medium text-text mb-4">How it works</h3>
		<ol class="list-decimal list-inside text-sm space-y-2 text-muted">
			<li>Mark what you've seen.</li>
			<li>Choose between two at a time.</li>
			<li>Your shelf takes shape over time. Later, you can keep separate shelves for different truths.</li>
		</ol>
		<p class="mt-4 text-sm text-muted">Movies is first. More shelves may come later.</p>
		<p class="mt-4 text-xs text-faint">The Shelf is earned, not curated.</p>
		<button
			class="mt-4 w-full rounded-lg bg-bg border border-border py-2 text-sm text-text hover:bg-surface transition-colors"
			onclick={onclose}
		>
			Close
		</button>
	</div>
</div>
