<script lang="ts">
	import { fade } from 'svelte/transition';

	interface Props {
		onTryGreatest: () => void;
		onNotNow: () => void;
	}

	let { onTryGreatest, onNotNow }: Props = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onNotNow();
	}
</script>

<div
	class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
	role="button"
	tabindex="-1"
	onclick={onNotNow}
	onkeydown={handleKeydown}
	transition:fade={{ duration: 150 }}
>
	<div
		class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl"
		role="dialog"
		aria-modal="true"
		aria-labelledby="greatest-modal-title"
		tabindex="-1"
		onclick={(e) => e.stopPropagation()}
		onkeydown={(e) => e.stopPropagation()}
	>
		<h2 id="greatest-modal-title" class="mb-4 text-lg font-medium text-text">
			New lens: Greatest
		</h2>

		<div class="mb-6 space-y-3 text-sm leading-relaxed text-muted">
			<p><span class="font-medium text-text">Favorites</span> is what you love.</p>
			<p><span class="font-medium text-text">Greatest</span> is for what you most respect.</p>
			<p>Try it now, or keep it hidden (you can enable it later in Settings).</p>
		</div>

		<div class="flex flex-col gap-3">
			<button
				onclick={onTryGreatest}
				class="w-full rounded-lg bg-accent py-3 font-medium text-white hover:bg-opacity-90 active:scale-[0.98]"
			>
				Try Greatest
			</button>
			<button
				onclick={onNotNow}
				class="w-full rounded-lg border border-border bg-bg py-3 font-medium text-muted hover:text-text"
			>
				Not now
			</button>
		</div>
	</div>
</div>
