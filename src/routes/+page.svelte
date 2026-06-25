<script lang="ts">
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import ShelfBlock from '$lib/components/ShelfBlock.svelte';
	import TitleTile from '$lib/components/TitleTile.svelte';
	import SnapshotBlock from '$lib/components/SnapshotBlock.svelte';
	import InterruptedSessionBanner from '$lib/components/InterruptedSessionBanner.svelte';
	import OnboardingView from '$lib/components/OnboardingView.svelte';
	import TitleSearchOverlay from '$lib/components/TitleSearchOverlay.svelte';
	import TitleActionsSheet from '$lib/components/TitleActionsSheet.svelte';
	import PlacementMiniRun from '$lib/components/PlacementMiniRun.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import { toastStore } from '$lib/stores/toast';
	import ShelfEducationCard from '$lib/components/ShelfEducationCard.svelte';
	import ShelvesInfoSheet from '$lib/components/ShelvesInfoSheet.svelte';
	import ShelfTabs from '$lib/components/ShelfTabs.svelte';
	import LockedGreatestSheet from '$lib/components/LockedGreatestSheet.svelte';
	import GreatestUnlockModal from '$lib/components/GreatestUnlockModal.svelte';
	import SessionChooserSheet from '$lib/components/SessionChooserSheet.svelte';
	import { shelvesStore, userStateStore, snapshotsStore, interruptedSessionStore } from '$lib/stores/user';
	import { ratingsStore } from '$lib/stores/ratings';
	import { titlesStore } from '$lib/stores/titles';
	import { sessionStore } from '$lib/stores/session';
	import { uiStateStore, dismissItem, isDismissed, setGreatestEligible, enableGreatest, hideGreatest, isGreatestVisible, shouldShowGreatestModal, markGreatestFrameSeen, markOnboardingComplete } from '$lib/stores/ui';
	import FramingHintModal from '$lib/components/FramingHintModal.svelte';
	import { computeShelfState } from '$lib/engine/shelf-state';
	import { checkUnlockCondition } from '$lib/engine/greatest-unlock';
	import { getShelfName } from '$lib/shelves';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import type { Title, ShelfId, SessionStartOptions } from '$lib/types';

	// UI state for overlays
	let showSearch = $state(false);
	let showTitleActions = $state(false);
	let showPlacement = $state(false);
	let showShelvesInfo = $state(false);
	let showLockedGreatest = $state(false);
	let showSessionChooser = $state(false);
	let showGreatestHint = $state(false);
	let selectedTitle = $state<Title | null>(null);
	let placementTitleId = $state<string | null>(null);
	let placementShelfId = $state<ShelfId>('favorites');

	// Active shelf tab
	let activeShelfId = $state<ShelfId>('favorites');

	// Interrupted session banner state
	let showInterruptedBanner = $state(false);

	onMount(() => {
		const interrupted = get(interruptedSessionStore);
		if (interrupted) {
			showInterruptedBanner = true;
			interruptedSessionStore.set(null);
		}

		// Sync shelf selector from detail page navigation
		const fromShelf = $page.url.searchParams.get('fromShelf');
		if (fromShelf === 'favorites' || fromShelf === 'greatest') {
			// Only sync if shelf is visible (eligible and not hidden)
			if (fromShelf === 'favorites' || isGreatestVisible(get(uiStateStore))) {
				activeShelfId = fromShelf;
			}
			// Clean up URL
			const url = new URL(window.location.href);
			url.searchParams.delete('fromShelf');
			history.replaceState({}, '', url);
		}
	});

	// Derived shelf data
	let favoritesShelf = $derived($shelvesStore.find(s => s.id === 'favorites'));
	let greatestShelf = $derived($shelvesStore.find(s => s.id === 'greatest'));
	let shelvedItems = $derived($userStateStore.filter(s => s.state === 'shelved'));

	// Favorites title IDs: shelf ordered list or raw shelved list
	let favoritesTitleIds = $derived(
		favoritesShelf?.orderedTitleIds.length
			? favoritesShelf.orderedTitleIds
			: shelvedItems.map(s => s.titleId).slice(0, 20)
	);

	// Greatest title IDs
	let greatestTitleIds = $derived(greatestShelf?.orderedTitleIds ?? []);

	function getTitle(id: string): Title {
		return $titlesStore.find(t => t.id === id) || { id, name: 'Unknown', year: 0 };
	}

	// Current shelf's titles based on active tab
	let currentShelfTitleIds = $derived(
		activeShelfId === 'favorites' ? favoritesTitleIds : greatestTitleIds
	);
	let currentShelfTitles = $derived(currentShelfTitleIds.map(id => getTitle(id)));

	// Home preview: limit to 6 items
	const PREVIEW_LIMIT = 6;
	let previewTitles = $derived(currentShelfTitles.slice(0, PREVIEW_LIMIT));
	let hasMoreItems = $derived(currentShelfTitles.length > PREVIEW_LIMIT);

	// Latest snapshot
	let latestSnapshot = $derived($snapshotsStore.length > 0 ? $snapshotsStore[0] : null);

	// Show onboarding if not yet completed (tracked in UI state, not by shelved count)
	let showOnboarding = $derived(!$uiStateStore.onboardingComplete);

	// Show education card after first session, if not dismissed
	let shouldShowEducationCard = $derived(
		$snapshotsStore.length > 0 && !isDismissed($uiStateStore.dismissed, 'shelf-education-card')
	);

	// Compute shelf states for labels
	let favoritesState = $derived(
		computeShelfState('favorites', favoritesTitleIds, $ratingsStore, $userStateStore)
	);
	let greatestState = $derived(
		computeShelfState('greatest', greatestTitleIds, $ratingsStore, $userStateStore)
	);

	// Current shelf's state label
	let currentShelfState = $derived(activeShelfId === 'favorites' ? favoritesState : greatestState);
	let shelfLabel = $derived(
		currentShelfState === 'settled'
			? undefined
			: currentShelfState.charAt(0).toUpperCase() + currentShelfState.slice(1)
	);
	let isEarlyPhase = $derived(favoritesState === 'forming');

	// Greatest visibility status
	let greatestVisible = $derived(isGreatestVisible($uiStateStore));

	// Computed values for session chooser (band availability)
	let activeShelfRankedCount = $derived(currentShelfTitleIds.length);
	let shelvedIdSet = $derived(new Set(shelvedItems.map((s) => s.titleId)));
	let shelvedInTop25 = $derived(
		currentShelfTitleIds.slice(0, 25).filter((id) => shelvedIdSet.has(id)).length
	);
	let shelvedInTop50 = $derived(
		currentShelfTitleIds.slice(0, 50).filter((id) => shelvedIdSet.has(id)).length
	);

	// Check and record Greatest eligibility when Favorites becomes settled (one-way latch)
	$effect(() => {
		if (!$uiStateStore.greatestEligible && checkUnlockCondition(favoritesState)) {
			setGreatestEligible();
		}
	});

	// Reset to Favorites if Greatest becomes hidden while viewing it
	$effect(() => {
		if (!greatestVisible && activeShelfId === 'greatest') {
			activeShelfId = 'favorites';
		}
	});

	// Shelf tabs configuration - only show Greatest if visible (eligible AND not hidden)
	let shelfTabs = $derived(
		greatestVisible
			? [
					{ id: 'favorites' as ShelfId, name: 'Favorites', isLocked: false },
					{ id: 'greatest' as ShelfId, name: 'Greatest', isLocked: false }
				]
			: [{ id: 'favorites' as ShelfId, name: 'Favorites', isLocked: false }]
	);

	// Show unlock modal if Greatest is eligible but user hasn't made a choice yet
	let showGreatestModal = $derived(shouldShowGreatestModal($uiStateStore));

	function handleStartSession() {
		sessionStore.reset();
		sessionStore.startSession(activeShelfId);
		goto('/session');
	}

	// Shelf tab handlers
	function handleShelfSelect(shelfId: ShelfId) {
		activeShelfId = shelfId;
	}

	function handleLockedShelfTap(_shelfId: ShelfId) {
		showLockedGreatest = true;
	}

	function handleCloseLockedGreatest() {
		showLockedGreatest = false;
	}

	// Greatest unlock modal handlers
	function handleTryGreatest() {
		enableGreatest();
		if (!$uiStateStore.hasSeenGreatestFrame) {
			showGreatestHint = true;
		} else {
			activeShelfId = 'greatest';
		}
	}

	function handleNotNow() {
		hideGreatest();
	}

	function handleGreatestHintDismiss() {
		markGreatestFrameSeen();
		showGreatestHint = false;
		activeShelfId = 'greatest';
	}

	// Session chooser handlers
	function handleOpenSessionChooser() {
		showSessionChooser = true;
	}

	function handleCloseSessionChooser() {
		showSessionChooser = false;
	}

	function handleSessionChooserStart(shelfId: ShelfId, options?: SessionStartOptions) {
		// If starting a session for a different shelf, switch active shelf first
		if (shelfId !== activeShelfId) {
			activeShelfId = shelfId;
		}
		sessionStore.reset();
		sessionStore.startSession(shelfId, options);

		// Check if band-restricted session failed to generate any prompts
		const sessionState = get(sessionStore);
		if (options?.bandRestricted && sessionState.isComplete && sessionState.activeSession?.prompts.length === 0) {
			// Fall back to regular session with toast
			const bandSize = options.bandRestricted.bandEnd;
			toastStore.show({ message: `Not enough variety in top ${bandSize} yet — running a regular session.` });
			sessionStore.reset();
			sessionStore.startSession(shelfId);
		}

		goto('/session');
	}

	// Education card handlers
	function handleDismissEducationCard() {
		dismissItem('shelf-education-card');
	}

	function handleLearnMore() {
		dismissItem('shelf-education-card');
		showShelvesInfo = true;
	}

	function handleInfoClick() {
		showShelvesInfo = true;
	}

	// Search handlers
	function handleOpenSearch() {
		showSearch = true;
	}

	function handleCloseSearch() {
		showSearch = false;
	}

	function handleSearchSelect(title: Title) {
		showSearch = false;
		selectedTitle = title;
		showTitleActions = true;
	}

	// Title Actions handlers
	function handleTitleClick(title: Title) {
		selectedTitle = title;
		showTitleActions = true;
	}

	function handleCloseTitleActions() {
		showTitleActions = false;
		selectedTitle = null;
	}

	function handleStartPlacement(titleId: string, shelfId: ShelfId) {
		placementTitleId = titleId;
		placementShelfId = shelfId;
		showTitleActions = false;
		selectedTitle = null;
		showPlacement = true;
	}

	// Placement handlers
	function handlePlacementComplete() {
		showPlacement = false;
		placementTitleId = null;
		toastStore.show({ message: 'Placement updated' });
	}

	function handlePlacementCancel() {
		showPlacement = false;
		placementTitleId = null;
	}
</script>

{#if showOnboarding}
	<OnboardingView onComplete={markOnboardingComplete} />
{:else}
	<div class="min-h-screen bg-bg" style="padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 12rem);">
		<!-- Home Header -->
		<header class="sticky top-0 z-10 border-b border-border bg-bg/95 px-4 py-4 backdrop-blur-sm" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
			<div class="mx-auto flex max-w-md items-center justify-between">
				<div>
				<div class="text-xs uppercase tracking-wide text-muted">Movies</div>
				<h1 class="text-xl font-medium text-text">Shelf</h1>
			</div>
				<div class="flex items-center space-x-4">
					<button class="text-muted hover:text-text" onclick={handleOpenSearch} aria-label="Find a movie">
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
								d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
							/>
						</svg>
					</button>
					<a href="/settings" class="text-muted hover:text-text">
						<!-- Settings Icon Placeholder -->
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
								d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 0 1 0 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 0 1 0-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.581-.495.644-.869l.214-1.281Z"
							/>
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
							/>
						</svg>
					</a>
				</div>
			</div>
		</header>

		<main class="mx-auto max-w-md space-y-8 px-4 py-8">
			<!-- Interrupted Session Banner -->
			{#if showInterruptedBanner}
				<InterruptedSessionBanner />
			{/if}

			<!-- Snapshot Block (if available) -->
			{#if latestSnapshot}
				<SnapshotBlock snapshot={latestSnapshot} {isEarlyPhase} />
			{/if}

			<!-- Desktop In-flow CTA -->
			<div class="hidden space-y-3 md:block">
				<div class="flex items-center gap-1">
					<button
						onclick={handleStartSession}
						class="shadow-soft flex flex-1 flex-col items-center justify-center rounded-2xl bg-accent py-4 text-white hover:bg-opacity-90 active:scale-[0.98] active:bg-opacity-95"
					>
						<span class="text-lg font-medium">Start session</span>
						<span class="text-sm opacity-80">~1–2 minutes. A little clearer each time.</span>
					</button>
					<button
						onclick={handleOpenSessionChooser}
						class="self-stretch flex items-center justify-center px-2 text-muted/60 hover:text-muted active:text-text transition-colors"
						aria-label="Choose session type"
					>
						<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-4 w-4">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 6.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 12.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 18.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z" />
						</svg>
					</button>
				</div>
				<div class="flex justify-center">
					<button
						onclick={handleOpenSearch}
						class="py-2 text-center text-sm font-medium text-muted hover:text-text"
					>
						Find a movie
					</button>
				</div>
			</div>

				<!-- Shelf Tabs (only show when multiple shelves visible) -->
			{#if shelfTabs.length > 1}
				<ShelfTabs
					shelves={shelfTabs}
					{activeShelfId}
					onSelect={handleShelfSelect}
					onLockedTap={handleLockedShelfTap}
				/>
			{/if}

			<!-- Current Shelf Block -->
			<ShelfBlock
				title={getShelfName(activeShelfId)}
				label={shelfLabel}
				onInfoClick={handleInfoClick}
			>
				{#if currentShelfTitles.length === 0}
					<div class="rounded-xl border border-dashed border-border px-4 py-8 text-center">
						<p class="text-muted">Your shelf is empty.</p>
						<p class="mt-1 text-sm text-faint">Start a session to begin building.</p>
					</div>
				{:else}
					{#each previewTitles as title}
						<TitleTile {title} state="shelved" onclick={() => handleTitleClick(title)} />
					{/each}
					{#if hasMoreItems}
						<a
							href="/shelf/{activeShelfId}"
							class="flex items-center justify-center gap-1 py-3 text-sm font-medium text-muted hover:text-text transition-colors"
						>
							<span>View all</span>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 20 20"
								fill="currentColor"
								class="w-4 h-4"
							>
								<path
									fill-rule="evenodd"
									d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
									clip-rule="evenodd"
								/>
							</svg>
						</a>
					{/if}
				{/if}
			</ShelfBlock>
		</main>

		<!-- Bottom CTA Bar -->
		<div
			class="fixed bottom-0 left-0 right-0 border-t border-border bg-gradient-to-t from-bg via-bg to-bg/90 p-4 backdrop-blur-sm md:hidden"
			style="padding-bottom: calc(env(safe-area-inset-bottom) + 1rem);"
		>
			<div class="mx-auto max-w-md space-y-3">
				<div class="flex items-center gap-1">
					<button
						onclick={handleStartSession}
						class="shadow-soft flex flex-1 flex-col items-center justify-center rounded-2xl bg-accent py-4 text-white hover:bg-opacity-90 active:scale-[0.98] active:bg-opacity-95"
					>
						<span class="text-lg font-medium">Start session</span>
						<span class="text-sm opacity-80">~1–2 minutes. A little clearer each time.</span>
					</button>
					<button
						onclick={handleOpenSessionChooser}
						class="self-stretch flex items-center justify-center px-2 text-muted/60 hover:text-muted active:text-text transition-colors"
						aria-label="Choose session type"
					>
						<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="h-4 w-4">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 6.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 12.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 18.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z" />
						</svg>
					</button>
				</div>
				<div class="flex justify-center">
					<button
						onclick={handleOpenSearch}
						class="py-2 text-center text-sm font-medium text-muted hover:text-text"
					>
						Find a movie
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Overlays -->
{#if showSearch}
	<TitleSearchOverlay onselect={handleSearchSelect} onclose={handleCloseSearch} />
{/if}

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

{#if shouldShowEducationCard && !showGreatestModal}
	<ShelfEducationCard onDismiss={handleDismissEducationCard} onLearnMore={handleLearnMore} />
{/if}

{#if showShelvesInfo}
	<ShelvesInfoSheet onclose={() => (showShelvesInfo = false)} />
{/if}

{#if showLockedGreatest}
	<LockedGreatestSheet onclose={handleCloseLockedGreatest} />
{/if}

{#if showSessionChooser}
	<SessionChooserSheet
		{activeShelfId}
		{activeShelfRankedCount}
		shelvedInTop25={shelvedInTop25}
		shelvedInTop50={shelvedInTop50}
		isGreatestVisible={greatestVisible}
		onStartSession={handleSessionChooserStart}
		onclose={handleCloseSessionChooser}
	/>
{/if}

{#if showGreatestModal}
	<GreatestUnlockModal
		onTryGreatest={handleTryGreatest}
		onNotNow={handleNotNow}
	/>
{/if}

{#if showGreatestHint}
	<FramingHintModal shelf="greatest" onDismiss={handleGreatestHintDismiss} />
{/if}
