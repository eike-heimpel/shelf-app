<script lang="ts">
	import { titlesStore, customTitlesStore } from '$lib/stores/titles';
	import { onlineSearchEnabledStore, hasAcceptedOnlineSearchDisclosureStore, applyDiscoveryOutcome, isTitleShelved } from '$lib/stores/user';
	import { searchMovies } from '$lib/api';
	import TitleTile from '$lib/components/TitleTile.svelte';
	import OnlineSearchDisclosure from '$lib/components/OnlineSearchDisclosure.svelte';
	import DiscoveryCard from '$lib/components/DiscoveryCard.svelte';
	import TitleActionsSheet from '$lib/components/TitleActionsSheet.svelte';
	import type { Title, DiscoveryOutcome } from '$lib/types';
	import { fade } from 'svelte/transition';

	interface Props {
		onselect: (title: Title) => void;
		onclose: () => void;
		showSuggestions?: boolean;
		directAdd?: boolean;
	}

	let { onselect, onclose, showSuggestions = false, directAdd = false }: Props = $props();

	// Discovery card state
	let showDiscoveryCard = $state(false);
	let selectedSearchTitle = $state<Title | null>(null);

	// Title actions sheet state (for shelved titles)
	let showTitleActions = $state(false);

	let searchQuery = $state('');
	let searchInput: HTMLInputElement;

	// Manual add form state
	let showManualForm = $state(false);
	let manualName = $state('');
	let manualYear = $state('');

	// Online search state
	let onlineResults = $state<Title[]>([]);
	let onlineLoading = $state(false);
	let onlineError = $state<string | null>(null);
	let onlineSearched = $state(false);

	// Disclosure modal state
	let showDisclosure = $state(false);

	function generateId(): string {
		return Math.random().toString(36).substring(2, 15);
	}

	function handleManualAdd() {
		const trimmedName = manualName.trim();
		if (!trimmedName) return;

		const yearNum = manualYear.trim() ? parseInt(manualYear, 10) : null;
		const newTitle: Title = {
			id: generateId(),
			name: trimmedName,
			year: isNaN(yearNum as number) ? null : yearNum
		};

		customTitlesStore.update((titles) => [...titles, newTitle]);
		onselect(newTitle);
	}

	function openManualForm() {
		manualName = searchQuery;
		manualYear = '';
		showManualForm = true;
		showDisclosure = false;
	}

	function handleSearchOnlineClick() {
		const hasAccepted = $hasAcceptedOnlineSearchDisclosureStore;

		if (hasAccepted) {
			// Already accepted disclosure - just search
			// (Also handles case where it was disabled in settings but user tries to search)
			onlineSearchEnabledStore.set(true);  // Re-enable if disabled
			doOnlineSearch();
		} else {
			// First time - show disclosure
			showDisclosure = true;
		}
	}

	function handleDisclosureAccept() {
		hasAcceptedOnlineSearchDisclosureStore.set(true);
		onlineSearchEnabledStore.set(true);
		showDisclosure = false;
		doOnlineSearch();
	}

	async function doOnlineSearch() {
		onlineLoading = true;
		onlineError = null;

		const result = await searchMovies(searchQuery);

		onlineSearched = true;
		if (result.ok) {
			onlineResults = result.results;
		} else {
			onlineError = "Online search is unavailable. You may be offline, or the server isn't reachable.";
		}

		onlineLoading = false;
	}

	function handleOnlineSelect(title: Title) {
		// Check if already in custom titles to avoid duplicates
		const existing = $customTitlesStore.find((t) => t.id === title.id);
		if (!existing) {
			customTitlesStore.update((titles) => [...titles, title]);
		}
		handleTitleSelect(title);
	}

	function handleTitleSelect(title: Title) {
		if (directAdd) {
			onselect(title);
		} else if (isTitleShelved(title.id)) {
			selectedSearchTitle = title;
			showTitleActions = true;
		} else {
			selectedSearchTitle = title;
			showDiscoveryCard = true;
		}
	}

	function handleTitleActionsClose() {
		showTitleActions = false;
		selectedSearchTitle = null;
	}

	function handleDiscoveryResult(outcome: DiscoveryOutcome) {
		if (!selectedSearchTitle) return;

		// Add to custom titles if from online search (check if it exists)
		const existing = $customTitlesStore.find((t) => t.id === selectedSearchTitle!.id);
		if (!existing) {
			customTitlesStore.update((titles) => [...titles, selectedSearchTitle!]);
		}

		// Apply the discovery outcome
		applyDiscoveryOutcome(selectedSearchTitle.id, outcome);

		// Close overlay
		onclose();
	}

	function handleDiscoveryCancel() {
		showDiscoveryCard = false;
		selectedSearchTitle = null;
	}

	// Reset online search state when query changes
	$effect(() => {
		searchQuery;
		onlineResults = [];
		onlineSearched = false;
		onlineError = null;
		showManualForm = false;
		showDisclosure = false;
		showDiscoveryCard = false;
		showTitleActions = false;
		selectedSearchTitle = null;
	});

	// Focus search input on mount
	$effect(() => {
		if (searchInput) {
			searchInput.focus();
		}
	});

	// Limit results for performance and cleanliness
	let filteredTitles = $derived(
		searchQuery.length > 0
			? $titlesStore
					.filter((t) => t.name.toLowerCase().includes(searchQuery.toLowerCase()))
					.slice(0, 20)
			: []
	);

	// Suggested starters if query is empty (only for onboarding)
	let suggestedTitles = $derived(
		showSuggestions && searchQuery.length === 0 ? $titlesStore.slice(0, 5) : []
	);

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			onclose();
		}
	}
</script>

{#if showDisclosure}
	<OnlineSearchDisclosure onAccept={handleDisclosureAccept} onManualAdd={openManualForm} />
{/if}

{#if showDiscoveryCard && selectedSearchTitle}
	<!-- Discovery card overlay -->
	<div
		class="fixed inset-0 z-60 flex flex-col bg-bg"
		transition:fade={{ duration: 200 }}
	>
		<div class="flex items-center justify-between p-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
			<button onclick={handleDiscoveryCancel} class="text-sm font-medium text-muted hover:text-text">
				Back
			</button>
		</div>
		<div class="flex-1">
			<DiscoveryCard
				title={selectedSearchTitle}
				onResult={handleDiscoveryResult}
			/>
		</div>
	</div>
{:else if showTitleActions && selectedSearchTitle}
	<!-- Title actions sheet for shelved titles -->
	<TitleActionsSheet
		title={selectedSearchTitle}
		onclose={handleTitleActionsClose}
	/>
{:else}
<div
	class="fixed inset-0 z-50 flex flex-col bg-bg/95 backdrop-blur-md"
	transition:fade={{ duration: 200 }}
	role="dialog"
	aria-modal="true"
>
	<!-- Header / Close -->
	<div class="flex items-center justify-between border-b border-border p-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
		<h2 class="text-lg font-medium text-text">Find a movie</h2>
		<button onclick={onclose} class="p-2 text-muted hover:text-text"> Close </button>
	</div>

	<!-- Search Input -->
	<div class="p-4">
		<!-- svelte-ignore a11y_autofocus -->
		<input
			type="text"
			bind:value={searchQuery}
			bind:this={searchInput}
			onkeydown={handleKeydown}
			autofocus
			placeholder="Search movies..."
			class="w-full rounded-xl border border-border bg-surface px-4 py-3 text-lg text-text placeholder:text-muted/50 focus:border-text focus:outline-none"
		/>
		{#if showSuggestions && searchQuery.length === 0}
			<p class="mt-2 text-sm text-faint">Any choice works. This just helps us start relevant.</p>
		{/if}
	</div>

	<!-- Results -->
	<div class="flex-1 overflow-y-auto px-4 pb-8">
		{#if searchQuery.length > 0 && filteredTitles.length === 0}
			<div class="py-8 text-center">
				{#if onlineLoading}
					<p class="text-muted">Searching<span class="animate-ellipsis"></span></p>
				{:else}
					<p class="text-muted">No movies found for "{searchQuery}".</p>
				{/if}

				<!-- Online search section -->
				{#if !onlineSearched && !onlineLoading}
					<button
						onclick={handleSearchOnlineClick}
						disabled={onlineLoading}
						class="mt-4 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-surface/80 disabled:opacity-50"
					>
						Search online
					</button>
				{:else if onlineResults.length > 0}
					<div class="mt-4 space-y-2 text-left">
						<h3 class="text-xs font-bold uppercase tracking-widest text-muted">
							Online Results
						</h3>
						{#each onlineResults as title}
							<button
								onclick={() => handleOnlineSelect(title)}
								disabled={onlineLoading}
								class="flex w-full items-center space-x-3 rounded-xl border border-transparent bg-surface p-3 transition-colors hover:border-border/50 disabled:opacity-50"
							>
								<div class="spine-mark bg-border"></div>
								<div class="text-left">
									<p class="text-base font-medium leading-tight text-text">{title.name}</p>
									{#if title.year}
										<p class="text-sm text-muted">{title.year}</p>
									{/if}
								</div>
							</button>
						{/each}
					</div>
				{:else if onlineSearched && !onlineError}
					<p class="mt-4 text-sm text-muted">No results found online.</p>
				{/if}

				{#if onlineError}
					<p class="mt-4 text-sm text-muted">{onlineError}</p>
				{/if}

				<!-- Manual add section -->
				{#if !showManualForm}
					<button
						onclick={openManualForm}
						class="mt-4 rounded-lg border border-dashed border-border bg-transparent px-4 py-2 text-sm text-muted hover:bg-surface/50"
					>
						Add manually
					</button>
				{:else}
					<div class="mt-4 space-y-3 rounded-xl border border-border bg-surface p-4 text-left">
						<h3 class="text-xs font-bold uppercase tracking-widest text-muted">Add manually</h3>
						<input
							type="text"
							bind:value={manualName}
							placeholder="Movie title"
							class="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted/50 focus:border-text focus:outline-none"
						/>
						<input
							type="text"
							inputmode="numeric"
							bind:value={manualYear}
							placeholder="Year (optional)"
							class="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted/50 focus:border-text focus:outline-none"
						/>
						<button
							onclick={handleManualAdd}
							disabled={!manualName.trim()}
							class="w-full rounded-lg bg-accent px-4 py-2 text-sm font-medium text-bg hover:bg-accent/90 disabled:opacity-50"
						>
							Add
						</button>
					</div>
				{/if}
			</div>
		{:else if showSuggestions && searchQuery.length === 0}
			<div class="mt-4 space-y-2">
				<h3 class="text-xs font-bold uppercase tracking-widest text-muted">Popular Starters</h3>
				{#each suggestedTitles as title}
					<TitleTile {title} state="unrated" onclick={() => handleTitleSelect(title)} />
				{/each}
			</div>
		{:else}
			<div class="space-y-2">
				{#each filteredTitles as title}
					<TitleTile {title} state="unrated" onclick={() => handleTitleSelect(title)} />
				{/each}
			</div>

			<!-- Online search and manual add when local results exist -->
			{#if searchQuery.length > 0}
				<div class="mt-6 border-t border-border pt-4 text-center">
					{#if onlineLoading}
						<p class="text-sm text-muted">Searching<span class="animate-ellipsis"></span></p>
					{:else if !onlineSearched}
						<button
							onclick={handleSearchOnlineClick}
							class="text-sm text-muted hover:text-text"
						>
							Not finding it? Search online
						</button>
					{:else if onlineResults.length > 0}
						<div class="space-y-2 text-left">
							<h3 class="text-xs font-bold uppercase tracking-widest text-muted">
								Online Results
							</h3>
							{#each onlineResults as title}
								<button
									onclick={() => handleOnlineSelect(title)}
									disabled={onlineLoading}
									class="flex w-full items-center space-x-3 rounded-xl border border-transparent bg-surface p-3 transition-colors hover:border-border/50 disabled:opacity-50"
								>
									<div class="spine-mark bg-border"></div>
									<div class="text-left">
										<p class="text-base font-medium leading-tight text-text">{title.name}</p>
										{#if title.year}
											<p class="text-sm text-muted">{title.year}</p>
										{/if}
									</div>
								</button>
							{/each}
						</div>
					{:else if !onlineError}
						<p class="text-sm text-muted">No additional results found online.</p>
					{/if}

					{#if onlineError}
						<p class="mt-2 text-sm text-muted">{onlineError}</p>
					{/if}

					<!-- Manual add option -->
					{#if !showManualForm}
						<button
							onclick={openManualForm}
							class="mt-4 rounded-lg border border-dashed border-border bg-transparent px-4 py-2 text-sm text-muted hover:bg-surface/50"
						>
							Add manually
						</button>
					{:else}
						<div class="mt-4 space-y-3 rounded-xl border border-border bg-surface p-4 text-left">
							<h3 class="text-xs font-bold uppercase tracking-widest text-muted">Add manually</h3>
							<input
								type="text"
								bind:value={manualName}
								placeholder="Movie title"
								class="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted/50 focus:border-text focus:outline-none"
							/>
							<input
								type="text"
								inputmode="numeric"
								bind:value={manualYear}
								placeholder="Year (optional)"
								class="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted/50 focus:border-text focus:outline-none"
							/>
							<button
								onclick={handleManualAdd}
								disabled={!manualName.trim()}
								class="w-full rounded-lg bg-accent px-4 py-2 text-sm font-medium text-bg hover:bg-accent/90 disabled:opacity-50"
							>
								Add
							</button>
						</div>
					{/if}
				</div>
			{/if}
		{/if}
	</div>
</div>
{/if}
