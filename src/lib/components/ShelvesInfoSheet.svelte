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
		<h3 class="font-medium text-text mb-3">Two lenses, two truths.</h3>

		<div class="space-y-3 text-sm text-muted">
			<p>
				<span class="font-medium text-text">Favorites</span> is what you love — the movies you return
				to, recommend first, can't imagine life without.
			</p>
			<p>
				<span class="font-medium text-text">Greatest</span> is what you most respect — films you
				admire for craft, ambition, or cultural weight, even if you don't rewatch them as often.
			</p>
			<p>Greatest unlocks later, once your Favorites has had time to form.</p>
			<p>Your library, your truth.</p>
		</div>

		<button
			class="mt-5 w-full rounded-lg bg-bg border border-border py-2 text-sm text-text hover:bg-surface transition-colors"
			onclick={onclose}
		>
			Close
		</button>
	</div>
</div>
