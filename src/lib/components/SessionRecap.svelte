<script lang="ts">
	import type { Result, Title, DiscoveryOutcome } from '$lib/types';
	import { titlesStore } from '$lib/stores/titles';

	interface Props {
		results: Result[];
		watchlistAdditions?: string[];
		onDone: () => void;
		onTitleClick?: (title: Title) => void;
	}

	let { results, watchlistAdditions = [], onDone, onTitleClick }: Props = $props();

	function handleTitleClick(titleId: string) {
		if (!onTitleClick) return;
		const title = getTitle(titleId);
		if (title.id !== 'unknown') {
			onTitleClick(title);
		}
	}

	let showAllComparisons = $state(false);
	const INITIAL_COMPARISONS_SHOWN = 6;

	function getTitle(id: string): Title {
		const t = $titlesStore.find((t) => t.id === id);
		return t || { id: 'unknown', name: 'Unknown Title', year: 0 };
	}

	let discoveryResults = $derived(results.filter((r) => r.kind === 'discovery'));
	let compareResults = $derived(results.filter((r) => r.kind === 'compare'));
	let visibleComparisons = $derived(
		showAllComparisons ? compareResults : compareResults.slice(0, INITIAL_COMPARISONS_SHOWN)
	);
	let hasMoreComparisons = $derived(compareResults.length > INITIAL_COMPARISONS_SHOWN);

	function getOutcomeLabel(outcome: DiscoveryOutcome): string {
		switch (outcome) {
			case 'shelved': return 'On shelf';
			case 'rejected_seen': return 'Not for me';
			case 'watchlist': return 'Saved';
			case 'rejected_unseen': return 'Not for me';
		}
	}

	</script>

<div class="flex h-full flex-col items-center px-6 py-8" style="padding-top: calc(env(safe-area-inset-top, 0px) + 2rem);">
	<h2 class="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-muted">Session recap</h2>

	<!-- Summary line -->
	<p class="mb-6 text-sm text-faint">
		{#if compareResults.length > 0 && discoveryResults.length > 0}
			{compareResults.length} comparison{compareResults.length === 1 ? '' : 's'} • {discoveryResults.length} discovered
		{:else if compareResults.length > 0}
			{compareResults.length} comparison{compareResults.length === 1 ? '' : 's'}
		{:else if discoveryResults.length > 0}
			{discoveryResults.length} discovered
		{/if}
	</p>

	<div class="w-full max-w-sm flex-1 space-y-6 overflow-y-auto">
		{#if discoveryResults.length > 0}
			<section>
				<h3 class="mb-3 text-xs font-bold uppercase tracking-widest text-faint">Discovery</h3>
				<ul class="space-y-2">
					{#each discoveryResults as result}
						{#if result.kind === 'discovery'}
							<li class="flex items-center justify-between gap-2 text-sm">
								<button
									class="text-text text-left hover:text-accent transition-colors"
									onclick={() => handleTitleClick(result.titleId)}
								>
									{getTitle(result.titleId).name}
								</button>
								<span
									class="paper-pill paper-pill-status {result.outcome === 'shelved' ? 'paper-pill-status-seen' : ''}"
								>
									{getOutcomeLabel(result.outcome)}
								</span>
							</li>
						{/if}
					{/each}
				</ul>
			</section>
		{/if}

		{#if watchlistAdditions.length > 0}
			<section>
				<h3 class="mb-3 text-xs font-bold uppercase tracking-widest text-faint">Saved</h3>
				<ul class="space-y-2">
					{#each watchlistAdditions as titleId}
						<li class="text-sm">
							<button
								class="text-text text-left hover:text-accent transition-colors"
								onclick={() => handleTitleClick(titleId)}
							>
								+ {getTitle(titleId).name}
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if compareResults.length > 0}
			<section>
				<h3 class="mb-3 text-xs font-bold uppercase tracking-widest text-faint">Compared</h3>
				<ul class="space-y-3">
					{#each visibleComparisons as result}
						{#if result.kind === 'compare'}
							<li class="text-sm">
								<button
									class="font-medium text-text text-left hover:text-accent transition-colors"
									onclick={() => handleTitleClick(result.winnerId)}
								>
									{getTitle(result.winnerId).name}
								</button>
								<div class="text-muted">
									over <button
										class="text-muted text-left hover:text-accent transition-colors"
										onclick={() => handleTitleClick(result.loserId)}
									>{getTitle(result.loserId).name}</button>
								</div>
							</li>
						{/if}
					{/each}
				</ul>
				{#if hasMoreComparisons && !showAllComparisons}
					<button
						onclick={() => (showAllComparisons = true)}
						class="mt-3 text-sm font-medium text-accent hover:underline"
					>
						Show all ({compareResults.length})
					</button>
				{/if}
			</section>
		{/if}
	</div>

	<button
		onclick={onDone}
		class="mt-8 w-full max-w-xs rounded-2xl bg-surface px-6 py-4 text-lg font-bold text-text shadow-sm transition-all hover:bg-surface2 hover:shadow-md active:scale-[0.98]"
	>
		Done
	</button>
</div>
