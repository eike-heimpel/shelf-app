<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { fly } from 'svelte/transition';
	import { sessionStore, incrementSessionWatchlistCount, decrementSessionWatchlistCount } from '$lib/stores/session';
	import { titlesStore } from '$lib/stores/titles';
	import { uiStateStore, incrementAbComparisonsCount, incrementGreatestAbComparisonsCount, markFavoritesFrameSeen } from '$lib/stores/ui';
	import { toastStore } from '$lib/stores/toast';
	import FramingHintModal from '$lib/components/FramingHintModal.svelte';
	import { successNotification } from '$lib/haptics';
	import DiscoveryCard from '$lib/components/DiscoveryCard.svelte';
	import ComparisonCard from '$lib/components/ComparisonCard.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import SessionRecap from '$lib/components/SessionRecap.svelte';
	import TitleActionsSheet from '$lib/components/TitleActionsSheet.svelte';
	import type { Title, Session, Prompt, DiscoveryOutcome } from '$lib/types';

	// Animation: user sees selection, then Svelte transitions handle the rest
	const COMMIT_DURATION = 350;
	const TRANSITION_OUT_MS = 180;
	const TRANSITION_IN_MS = 250;
	const TRANSITION_IN_DELAY = 80;

	let sessionState = $state<{
		activeSession: Session | null;
		currentPrompt: Prompt | null;
		isComplete: boolean;
		canUndo: boolean;
	}>({ activeSession: null, currentPrompt: null, isComplete: false, canUndo: false });

	let showRecap = $state(false);
	let showFavoritesHint = $state(false);
	let watchlistAdditions = $state<string[]>([]);
	let lastWatchlistAddedTitleId = $state<string | null>(null);

	function getDiscoveryMessage(outcome: DiscoveryOutcome): string {
		switch (outcome) {
			case 'shelved': return 'Added to shelf';
			case 'rejected_seen': return 'Not for me';
			case 'watchlist': return 'Saved for later';
			case 'rejected_unseen': return 'Not for me';
		}
	}

	// Title actions sheet state (for recap title clicks)
	let selectedTitle = $state<Title | null>(null);
	let showTitleActions = $state(false);

	// Animation state: track if we're showing the selection before transitioning
	let isCommitting = $state(false);
	let committedChoice = $state<string | null>(null);
	let displayedPrompt = $state<Prompt | null>(null);

	// Subscribe to store updates
	sessionStore.subscribe((value) => {
		sessionState = value;
	});

	// Derived values for easy access in template
	let activeSession = $derived(sessionState.activeSession);
	let currentPrompt = $derived(sessionState.currentPrompt);
	let isComplete = $derived(sessionState.isComplete);
	let canUndo = $derived(sessionState.canUndo);

	onMount(() => {
		showRecap = false;
		if (!activeSession) {
			sessionStore.startSession();
		}
	});

	// Sync displayedPrompt with currentPrompt when not committing
	$effect(() => {
		if (!isCommitting && currentPrompt !== displayedPrompt) {
			displayedPrompt = currentPrompt;
		}
	});

	// Show recap when session completes (only when not committing to let animation finish)
	$effect(() => {
		if (isComplete && !isCommitting && !showRecap) {
			showRecap = true;
			toastStore.dismiss();
			successNotification();
		}
	});


	function handleFavoritesHintDismiss() {
		markFavoritesFrameSeen();
		showFavoritesHint = false;
	}

	function handleRecapDone() {
		goto('/');
	}

	function handleRecapTitleClick(title: Title) {
		selectedTitle = title;
		showTitleActions = true;
	}

	function closeTitleActions() {
		showTitleActions = false;
		selectedTitle = null;
	}

	function handleDiscoveryResult(outcome: DiscoveryOutcome) {
		if (currentPrompt?.kind !== 'discovery' || isCommitting) return;

		const titleId = currentPrompt.titleId;

		// Start commit phase - show selection
		committedChoice = outcome;
		isCommitting = true;

		// Track watchlist additions for recap
		if (outcome === 'watchlist') {
			incrementSessionWatchlistCount();
			watchlistAdditions = [...watchlistAdditions, titleId];
			lastWatchlistAddedTitleId = titleId;
		} else {
			lastWatchlistAddedTitleId = null;
		}

		// Submit immediately (store updates, but we delay the visual transition)
		sessionStore.submitResult({
			kind: 'discovery',
			titleId,
			outcome
		});
		toastStore.show({
			message: getDiscoveryMessage(outcome),
			onUndo: handleUndo
		});

		// After commit phase, allow Svelte transition to take over
		setTimeout(() => {
			displayedPrompt = currentPrompt;
			committedChoice = null;
			isCommitting = false;
		}, COMMIT_DURATION);
	}

	function handleComparisonResult(winnerId: string) {
		if (currentPrompt?.kind !== 'compare' || isCommitting) return;

		// Start commit phase - show selection
		committedChoice = winnerId;
		isCommitting = true;

		// Capture values before submitResult (which updates the store and nulls currentPrompt)
		const loserId = currentPrompt.leftId === winnerId ? currentPrompt.rightId : currentPrompt.leftId;
		const shelfId = currentPrompt.shelfId;

		// Check if we need to show framing hint after this comparison
		const needsFavoritesHint = shelfId === 'favorites' && !$uiStateStore.hasSeenFavoritesFrame;

		// Submit immediately
		sessionStore.submitResult({
			kind: 'compare',
			winnerId,
			loserId,
			shelfId
		});
		incrementAbComparisonsCount();
		if (shelfId === 'greatest') {
			incrementGreatestAbComparisonsCount();
		}
		toastStore.show({
			message: 'Saved',
			onUndo: handleUndo
		});

		// After commit phase, allow Svelte transition to take over
		setTimeout(() => {
			displayedPrompt = currentPrompt;
			committedChoice = null;
			isCommitting = false;

			// Show framing hint after first Favorites A/B if not seen
			if (needsFavoritesHint) {
				showFavoritesHint = true;
			}
		}, COMMIT_DURATION);
	}

	function handleUndo() {
		if (lastWatchlistAddedTitleId) {
			// Remove from watchlist tracking
			watchlistAdditions = watchlistAdditions.filter((id) => id !== lastWatchlistAddedTitleId);
			decrementSessionWatchlistCount();
			lastWatchlistAddedTitleId = null;
		}
		sessionStore.undoResult();
		toastStore.dismiss();
	}

	// Helpers to get Title objects from IDs
	function getTitle(id: string): Title {
		const t = $titlesStore.find((t) => t.id === id);
		return t || { id: 'unknown', name: 'Unknown Title', year: 0 };
	}
</script>

<div class="flex h-screen w-full flex-col bg-bg">
	<!-- Minimal Header -->
	{#if !showRecap}
		<header class="flex items-center px-4 py-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
			<button onclick={() => goto('/')} class="text-sm font-medium text-muted hover:text-text">
				Close
			</button>
		</header>
	{/if}

	<main class="flex-1 overflow-hidden pb-8">
		{#if showRecap && activeSession}
			<SessionRecap results={activeSession.results} {watchlistAdditions} onDone={handleRecapDone} onTitleClick={handleRecapTitleClick} />
		{:else if displayedPrompt}
			{#key displayedPrompt}
				<div
					class="h-full"
					in:fly={{ x: 30, duration: TRANSITION_IN_MS, delay: TRANSITION_IN_DELAY }}
					out:fly={{ x: -30, duration: TRANSITION_OUT_MS }}
				>
					{#if displayedPrompt.kind === 'discovery'}
						<DiscoveryCard
							title={getTitle(displayedPrompt.titleId)}
							onResult={handleDiscoveryResult}
							{isCommitting}
							committedChoice={committedChoice as DiscoveryOutcome | null}
						/>
					{:else if displayedPrompt.kind === 'compare'}
						<ComparisonCard
							titleA={getTitle(displayedPrompt.leftId)}
							titleB={getTitle(displayedPrompt.rightId)}
							shelfId={activeSession?.shelfId}
							onResult={handleComparisonResult}
							{isCommitting}
							winnerId={committedChoice}
						/>
					{/if}
				</div>
			{/key}
		{:else}
			<!-- Loading or Transition State -->
			<div class="flex h-full items-center justify-center">
				<p class="text-muted animate-pulse">Loading...</p>
			</div>
		{/if}
	</main>

	{#if !isCommitting}
		<Toast />
	{/if}

	{#if showTitleActions && selectedTitle}
		<TitleActionsSheet title={selectedTitle} onclose={closeTitleActions} />
	{/if}

	{#if showFavoritesHint}
		<FramingHintModal shelf="favorites" onDismiss={handleFavoritesHintDismiss} />
	{/if}
</div>
