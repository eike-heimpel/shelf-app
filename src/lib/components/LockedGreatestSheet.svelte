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
		<!-- Header with lock icon -->
		<div class="mb-4 flex items-center gap-2">
			<svg
				xmlns="http://www.w3.org/2000/svg"
				fill="none"
				viewBox="0 0 24 24"
				stroke-width="1.5"
				stroke="currentColor"
				class="h-5 w-5 text-muted"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
				/>
			</svg>
			<h3 class="text-lg font-medium text-text">Greatest (locked)</h3>
		</div>

		<!-- Body -->
		<div class="mb-6 space-y-3 text-sm text-muted">
			<p>Favorites is what you love. Greatest is what you most respect.</p>
			<p>Greatest unlocks once your Favorites has settled.</p>
		</div>

		<!-- Close button -->
		<button
			class="w-full rounded-lg bg-bg border border-border py-3 text-sm font-medium text-text hover:border-accent transition-colors"
			onclick={onclose}
		>
			Got it
		</button>
	</div>
</div>
