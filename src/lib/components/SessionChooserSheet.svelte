<script lang="ts">
	import { fade } from 'svelte/transition';
	import type { ShelfId, SessionStartOptions } from '$lib/types';
	import { getShelfName } from '$lib/shelves';

	interface Props {
		activeShelfId: ShelfId;
		activeShelfRankedCount: number;
		shelvedInTop25: number;
		shelvedInTop50: number;
		isGreatestVisible: boolean;
		onStartSession: (shelfId: ShelfId, options?: SessionStartOptions) => void;
		onclose: () => void;
	}

	let {
		activeShelfId,
		activeShelfRankedCount,
		shelvedInTop25,
		shelvedInTop50,
		isGreatestVisible,
		onStartSession,
		onclose
	}: Props = $props();

	const MIN_SHELVED_FOR_BAND = 6;

	// Option availability
	let top25Enabled = $derived(activeShelfRankedCount >= 25 && shelvedInTop25 >= MIN_SHELVED_FOR_BAND);
	let top50Enabled = $derived(activeShelfRankedCount >= 50 && shelvedInTop50 >= MIN_SHELVED_FOR_BAND);

	// Other shelf info
	let otherShelfId = $derived<ShelfId>(activeShelfId === 'favorites' ? 'greatest' : 'favorites');
	let showOtherShelf = $derived(isGreatestVisible);

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}

	function handleRegularSession() {
		onStartSession(activeShelfId);
		onclose();
	}

	function handleDiscoveryOnly() {
		onStartSession(activeShelfId, { discoveryOnly: true });
		onclose();
	}

	function handleRefineTop25() {
		if (!top25Enabled) return;
		onStartSession(activeShelfId, { bandRestricted: { bandStart: 0, bandEnd: 25 } });
		onclose();
	}

	function handleRefineTop50() {
		if (!top50Enabled) return;
		onStartSession(activeShelfId, { bandRestricted: { bandStart: 0, bandEnd: 50 } });
		onclose();
	}

	function handleOtherShelfSession() {
		onStartSession(otherShelfId);
		onclose();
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
		<!-- Header -->
		<h3 class="mb-4 text-lg font-medium text-text">Start a session</h3>

		<!-- Options -->
		<div class="mb-4 space-y-2">
			<!-- 1. Regular session (recommended) -->
			<button
				class="flex w-full items-center justify-between rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-accent/50"
				onclick={handleRegularSession}
			>
				<div>
					<div class="font-medium text-text">{getShelfName(activeShelfId)} session</div>
					<div class="text-sm text-muted">Refine this shelf</div>
				</div>
			</button>

			<!-- 2. Discovery only -->
			<button
				class="flex w-full items-center justify-between rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-accent/50"
				onclick={handleDiscoveryOnly}
			>
				<div>
					<div class="font-medium text-text">Discovery only</div>
					<div class="text-sm text-muted">Expand your shelf</div>
				</div>
			</button>

			<!-- 3. Refine top 25 (only show when available) -->
			{#if top25Enabled}
				<button
					class="flex w-full items-center justify-between rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-accent/50"
					onclick={handleRefineTop25}
				>
					<div>
						<div class="font-medium text-text">Refine top 25</div>
						<div class="text-sm text-muted">Comparisons in your top 25</div>
					</div>
				</button>
			{/if}

			<!-- 4. Refine top 50 (only show when available) -->
			{#if top50Enabled}
				<button
					class="flex w-full items-center justify-between rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-accent/50"
					onclick={handleRefineTop50}
				>
					<div>
						<div class="font-medium text-text">Refine top 50</div>
						<div class="text-sm text-muted">Comparisons in your top 50</div>
					</div>
				</button>
			{/if}

			<!-- 5. Other shelf session (only if visible) -->
			{#if showOtherShelf}
				<button
					class="flex w-full items-center justify-between rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-accent/50"
					onclick={handleOtherShelfSession}
				>
					<div>
						<div class="font-medium text-text">{getShelfName(otherShelfId)} session</div>
						<div class="text-sm text-muted">
							{#if otherShelfId === 'greatest'}
								Rank what you most respect
							{:else}
								Rank what you love
							{/if}
						</div>
					</div>
				</button>
			{/if}
		</div>

		<!-- Cancel -->
		<button
			class="w-full rounded-lg border border-border bg-bg py-2 text-sm text-muted hover:text-text"
			onclick={onclose}
		>
			Cancel
		</button>
	</div>
</div>
