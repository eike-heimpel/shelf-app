<script lang="ts">
	import type { Snapshot } from '$lib/types';
	import { titlesStore } from '$lib/stores/titles';
	import { shelvesStore } from '$lib/stores/user';
	import { getShelfName } from '$lib/shelves';

	interface Props {
		snapshot: Snapshot;
		isEarlyPhase?: boolean;
	}

	let { snapshot, isEarlyPhase = false }: Props = $props();

	function getTitleName(id: string): string {
		const t = $titlesStore.find((t) => t.id === id);
		return t ? t.name : 'Unknown Title';
	}

	const MAX_NEW = 8;
	const MAX_TOP10_CHIPS = 3;
	const MIN_SHELF_SIZE_FOR_NOTABLE = 25;

	const curatedNew = $derived(snapshot.newTitleIds.slice(0, MAX_NEW));
	const newOverflow = $derived(
		snapshot.newTitleIds.length > MAX_NEW ? snapshot.newTitleIds.length - MAX_NEW : 0
	);

	const favoritesShelf = $derived($shelvesStore.find((s) => s.id === 'favorites'));
	const favoritesCount = $derived(favoritesShelf?.orderedTitleIds.length ?? 0);

	const showNotableShifts = $derived(
		snapshot.shelfId === 'favorites' && favoritesCount >= MIN_SHELF_SIZE_FOR_NOTABLE
	);

	const hasNewNumber1 = $derived(
		snapshot.top1Before !== undefined &&
		snapshot.top1After !== undefined &&
		snapshot.top1After !== snapshot.top1Before
	);

	const newInTop10 = $derived(snapshot.enteredTop10 ?? []);
	const newInTop10Display = $derived(newInTop10.slice(0, MAX_TOP10_CHIPS));
	const newInTop10Overflow = $derived(
		newInTop10.length > MAX_TOP10_CHIPS ? newInTop10.length - MAX_TOP10_CHIPS : 0
	);

	const hasNotableShifts = $derived(hasNewNumber1 || newInTop10.length > 0);

	const isEmpty = $derived(
		curatedNew.length === 0 &&
			(!showNotableShifts || !hasNotableShifts) &&
			snapshot.discoveryCount === 0 &&
			(!snapshot.watchlistCount || snapshot.watchlistCount === 0) &&
			!snapshot.showCatalogExhaustedMessage
	);
</script>

{#if isEmpty}
	<p class="text-sm text-muted italic">Nothing new this time — your shelf is holding steady.</p>
{:else}
	<div class="space-y-6 rounded-xl border border-border bg-surface/50 p-4">
		<header class="flex items-center justify-between">
			<div class="flex items-center gap-2">
				<h3 class="text-sm font-bold uppercase tracking-widest text-muted">Latest Snapshot</h3>
				<span class="paper-pill paper-pill-muted text-xs">{getShelfName(snapshot.shelfId)}</span>
			</div>
			<span class="text-xs text-muted/80">Just now</span>
		</header>

		{#if isEarlyPhase}
			<p class="text-sm text-muted">Early draft. Your shelf refines itself as you return.</p>
		{/if}

		{#if showNotableShifts && hasNotableShifts}
			<div class="space-y-3">
				<h4 class="text-xs font-medium text-text">Notable shifts</h4>
				{#if hasNewNumber1 && snapshot.top1After}
					<div class="space-y-1">
						<span class="text-xs text-muted">New #1</span>
						<div class="flex flex-wrap gap-2">
							<span class="paper-pill">{getTitleName(snapshot.top1After)}</span>
						</div>
					</div>
				{/if}
				{#if newInTop10.length > 0}
					<div class="space-y-1">
						<span class="text-xs text-muted">New in Top 10</span>
						<div class="flex flex-wrap gap-2">
							{#each newInTop10Display as id}
								<span class="paper-pill">{getTitleName(id)}</span>
							{/each}
							{#if newInTop10Overflow > 0}
								<span class="paper-pill paper-pill-muted">+{newInTop10Overflow} more</span>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		{#if curatedNew.length > 0}
			<div class="space-y-2">
				<h4 class="text-xs font-medium text-text">New to shelf</h4>
				<div class="flex flex-wrap gap-2">
					{#each curatedNew as id}
						<span class="paper-pill">
							{getTitleName(id)}
						</span>
					{/each}
					{#if newOverflow > 0}
						<span class="paper-pill paper-pill-muted">
							+{newOverflow} more
						</span>
					{/if}
				</div>
			</div>
		{/if}

		{#if snapshot.discoveryCount > 0 || (snapshot.watchlistCount && snapshot.watchlistCount > 0)}
			<div class="border-t border-border pt-3 space-y-1">
				{#if snapshot.discoveryCount > 0}
					<p class="text-sm text-text/80">
						Explored <span class="font-medium text-text">{snapshot.discoveryCount}</span> titles.
					</p>
				{/if}
				{#if snapshot.watchlistCount && snapshot.watchlistCount > 0}
					<p class="text-sm text-text/80">
						Saved <span class="font-medium text-text">{snapshot.watchlistCount}</span> for later.
					</p>
				{/if}
			</div>
		{/if}

		{#if snapshot.showCatalogExhaustedMessage}
			<div class="rounded-lg border border-border/70 bg-surface p-3 space-y-1">
				<p class="text-sm text-text">
					You've explored most of what you're likely to have seen. Sessions will focus more on refining your shelf.
				</p>
			</div>
		{/if}
	</div>
{/if}
