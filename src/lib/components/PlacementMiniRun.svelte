<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import type { Title, ShelfId } from '$lib/types';
	import { placementStore, type PlacementState } from '$lib/stores/placement';
	import { titlesStore } from '$lib/stores/titles';
	import { toastStore } from '$lib/stores/toast';
	import ComparisonCard from './ComparisonCard.svelte';
	import Toast from './Toast.svelte';

	interface Props {
		titleId: string;
		shelfId?: ShelfId;
		onComplete: () => void;
		onCancel: () => void;
	}

	let { titleId, shelfId = 'favorites', onComplete, onCancel }: Props = $props();

	// Animation timing (same as session page)
	const COMMIT_DURATION = 350;
	const TRANSITION_OUT_MS = 180;
	const TRANSITION_IN_MS = 250;
	const TRANSITION_IN_DELAY = 80;

	let placementState = $state<PlacementState>({
		active: false,
		focusTitleId: null,
		shelfId: null,
		currentPrompt: null,
		progress: { current: 0, total: 0 },
		isComplete: false,
		canUndo: false,
	});

	placementStore.subscribe((value) => {
		placementState = value;
	});

	let currentPrompt = $derived(placementState.currentPrompt);
	let progress = $derived(placementState.progress);
	let isComplete = $derived(placementState.isComplete);
	let canUndo = $derived(placementState.canUndo);

	// Get title name for header
	let focusTitle = $derived($titlesStore.find((t) => t.id === titleId));

	// Animation state
	let isCommitting = $state(false);
	let committedChoice = $state<string | null>(null);
	let displayedPrompt = $state<typeof currentPrompt>(null);

	onMount(() => {
		const success = placementStore.start(titleId, shelfId);
		if (!success) {
			onCancel();
		}

		return () => {
			placementStore.reset();
		};
	});

	// Sync displayedPrompt with currentPrompt when not committing
	$effect(() => {
		if (!isCommitting && currentPrompt !== displayedPrompt) {
			displayedPrompt = currentPrompt;
		}
	});

	$effect(() => {
		if (isComplete && !isCommitting) {
			const timer = setTimeout(onComplete, 300);
			return () => clearTimeout(timer);
		}
	});

	function getTitle(id: string): Title {
		const t = $titlesStore.find((t) => t.id === id);
		return t || { id: 'unknown', name: 'Unknown Title', year: 0 };
	}

	function handleUndo() {
		placementStore.undoResult();
		toastStore.dismiss();
	}

	function handleResult(winnerId: string) {
		if (isCommitting) return;

		// Start commit phase - show selection
		committedChoice = winnerId;
		isCommitting = true;

		// Submit immediately
		placementStore.submitResult(winnerId);
		toastStore.show({
			message: 'Saved',
			onUndo: handleUndo
		});

		// After commit phase, allow Svelte transition to take over
		setTimeout(() => {
			displayedPrompt = currentPrompt;
			committedChoice = null;
			isCommitting = false;
		}, COMMIT_DURATION);
	}
</script>

<div class="fixed inset-0 z-50 flex flex-col bg-bg">
	<!-- Header -->
	<header class="flex items-center justify-between px-4 py-4 border-b border-border">
		<button onclick={onCancel} class="text-sm font-medium text-muted hover:text-text">
			Cancel
		</button>
		<div class="text-center">
			<div class="text-xs font-bold uppercase tracking-widest text-faint">
				Placing
			</div>
			{#if focusTitle}
				<div class="text-sm text-text">{focusTitle.name}</div>
			{/if}
		</div>
		<div class="text-sm text-muted">
			{progress.current + 1}/{progress.total}
		</div>
	</header>

	<main class="flex-1 overflow-hidden">
		{#if displayedPrompt}
			{@const titleA = getTitle(displayedPrompt.leftId)}
			{@const titleB = getTitle(displayedPrompt.rightId)}
			{#key displayedPrompt}
				<div
					class="h-full"
					in:fly={{ x: 30, duration: TRANSITION_IN_MS, delay: TRANSITION_IN_DELAY }}
					out:fly={{ x: -30, duration: TRANSITION_OUT_MS }}
				>
					<ComparisonCard
						{titleA}
						{titleB}
						shelfId={displayedPrompt.shelfId}
						onResult={handleResult}
						{isCommitting}
						winnerId={committedChoice}
					/>
				</div>
			{/key}
		{:else if isComplete}
			<div class="flex h-full items-center justify-center">
				<p class="text-muted">Placement updated</p>
			</div>
		{:else}
			<div class="flex h-full items-center justify-center">
				<p class="text-muted animate-pulse">Loading...</p>
			</div>
		{/if}
	</main>

	{#if !isCommitting}
		<Toast />
	{/if}
</div>
