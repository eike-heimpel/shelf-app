<script lang="ts">
	import { page } from '$app/stores';
	import { shelvesStore, userStateStore } from '$lib/stores/user';
	import { titlesStore } from '$lib/stores/titles';
	import { toastStore } from '$lib/stores/toast';
	import TitleTile from '$lib/components/TitleTile.svelte';
	import TitleActionsSheet from '$lib/components/TitleActionsSheet.svelte';
	import PlacementMiniRun from '$lib/components/PlacementMiniRun.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import type { Title, ShelfId } from '$lib/types';

	const shelfId = $page.params.id;

	// UI state for overlays
	let showTitleActions = $state(false);
	let showPlacement = $state(false);
	let selectedTitle = $state<Title | null>(null);
	let placementTitleId = $state<string | null>(null);
	let placementShelfId = $state<ShelfId>('favorites');

	function handleTitleClick(title: Title) {
		selectedTitle = title;
		showTitleActions = true;
	}

	function handleCloseTitleActions() {
		showTitleActions = false;
		selectedTitle = null;
	}

	function handleStartPlacement(titleId: string, targetShelfId: ShelfId) {
		placementTitleId = titleId;
		placementShelfId = targetShelfId;
		showTitleActions = false;
		selectedTitle = null;
		showPlacement = true;
	}

	function handlePlacementComplete() {
		showPlacement = false;
		placementTitleId = null;
		toastStore.show({ message: 'Placement updated' });
	}

	function handlePlacementCancel() {
		showPlacement = false;
		placementTitleId = null;
	}

	// Filters
	let viewMode: 'shelf' | 'watchlist' = $state('shelf');
	let searchQuery = $state('');

	// Data
	let shelf = $derived($shelvesStore.find((s) => s.id === shelfId));
	let orderedIds = $derived(shelf ? shelf.orderedTitleIds : []);

	// If shelf doesn't exist or is empty, fallback to shelved titles sorted by recency
	let effectiveIds = $derived(
		orderedIds.length > 0
			? orderedIds
			: $userStateStore
					.filter((s) => s.state === 'shelved')
					.sort((a, b) => (b.lastTouchedAt ?? 0) - (a.lastTouchedAt ?? 0))
					.map((s) => s.titleId)
	);

	function getTitle(id: string): Title {
		return $titlesStore.find((t) => t.id === id) || { id, name: 'Unknown', year: 0 };
	}

	// Watchlist titles sorted by watchlistedAt (most recent first)
	let watchlistIds = $derived(
		$userStateStore
			.filter((s) => s.watchlist === true)
			.sort((a, b) => (b.watchlistedAt ?? 0) - (a.watchlistedAt ?? 0))
			.map((s) => s.titleId)
	);

	// Filtering Logic
	let filteredIds = $derived.by(() => {
		if (viewMode === 'watchlist') {
			if (searchQuery) {
				return watchlistIds.filter((id) => {
					const title = getTitle(id);
					return title.name.toLowerCase().includes(searchQuery.toLowerCase());
				});
			}
			return watchlistIds;
		}

		// Shelf view - show all, just apply search filter
		if (searchQuery) {
			return effectiveIds.filter((id) => {
				const title = getTitle(id);
				return title.name.toLowerCase().includes(searchQuery.toLowerCase());
			});
		}
		return effectiveIds;
	});
</script>

<div class="min-h-screen bg-bg pb-32">
	<header class="sticky top-0 z-10 border-b border-border bg-bg/95 backdrop-blur-sm px-4 py-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
		<div class="mx-auto flex max-w-md items-center space-x-4">
			<a href="/?fromShelf={shelfId}" class="text-muted hover:text-text" aria-label="Back to home">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="1.5"
					stroke="currentColor"
					class="h-6 w-6"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"
					/>
				</svg>
			</a>
			<h1 class="text-xl font-bold capitalize text-text">{shelfId}</h1>
		</div>
	</header>

	<main class="mx-auto max-w-md px-4 py-6 space-y-6">
		<!-- Search -->
		<div class="relative">
			<input
				type="text"
				placeholder="Search shelf..."
				bind:value={searchQuery}
				class="w-full rounded-xl border border-border bg-surface px-4 py-3 pl-11 text-text placeholder-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
			/>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				class="absolute left-4 top-3.5 h-5 w-5 text-muted"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
				/>
			</svg>
		</div>

		<!-- View Toggle -->
		<div class="flex space-x-2 -mt-2">
			<button
				class="paper-pill paper-pill-tab {viewMode === 'shelf' ? 'paper-pill-tab-active' : ''}"
				onclick={() => (viewMode = 'shelf')}
			>
				Shelf
			</button>
			<button
				class="paper-pill paper-pill-tab {viewMode === 'watchlist' ? 'paper-pill-tab-active' : ''}"
				onclick={() => (viewMode = 'watchlist')}
			>
				Saved
			</button>
		</div>

		<!-- List -->
		<div class="space-y-1">
			{#if filteredIds.length === 0}
				<div class="py-12 text-center text-muted">
					{#if viewMode === 'watchlist'}
						Nothing saved yet.
					{:else if searchQuery}
						No titles found.
					{:else}
						No titles on shelf yet.
					{/if}
				</div>
			{:else if viewMode === 'watchlist'}
				{#each filteredIds as id (id)}
					{@const title = getTitle(id)}
					{@const userState = $userStateStore.find((s) => s.titleId === id)}
					<TitleTile {title} state={userState?.state ?? 'watchlist'} onclick={() => handleTitleClick(title)} />
				{/each}
			{:else}
				<!-- Shelf view with ranks -->
				{#each filteredIds as id (id)}
					{@const title = getTitle(id)}
					{@const rank = effectiveIds.indexOf(id) + 1}
					<div class="flex items-center gap-3">
						<span class="w-6 text-right text-xs text-faint tabular-nums">{rank}</span>
						<div class="flex-1 min-w-0">
							<TitleTile {title} state="shelved" onclick={() => handleTitleClick(title)} />
						</div>
					</div>
				{/each}
			{/if}
		</div>
	</main>
</div>

<!-- Overlays -->
{#if showTitleActions && selectedTitle}
	<TitleActionsSheet
		title={selectedTitle}
		onclose={handleCloseTitleActions}
		onStartPlacement={handleStartPlacement}
	/>
{/if}

{#if showPlacement && placementTitleId}
	<PlacementMiniRun
		titleId={placementTitleId}
		shelfId={placementShelfId}
		onComplete={handlePlacementComplete}
		onCancel={handlePlacementCancel}
	/>
{/if}

<Toast />
