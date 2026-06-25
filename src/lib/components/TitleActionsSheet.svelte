<script lang="ts">
	import { fade } from 'svelte/transition';
	import type { Title, TitleState, ShelfId, DiscoveryOutcome } from '$lib/types';
	import { userStateStore, shelvesStore, applyDiscoveryOutcome, addToWatchlist, removeFromWatchlist, updateNote } from '$lib/stores/user';
	import { uiStateStore, isGreatestVisible } from '$lib/stores/ui';
	import { getTitleShelfPresence, requiresRemovalWarning, createShelfRemovalDelta } from '$lib/actions/seenState';
	import SeenStateWarningDialog from './SeenStateWarningDialog.svelte';

	const NOTE_MAX_LENGTH = 240;
	const NOTE_CHAR_WARNING_THRESHOLD = 200;

	interface Props {
		title: Title;
		onclose: () => void;
		onStartPlacement?: (titleId: string, shelfId: ShelfId) => void;
	}

	let { title, onclose, onStartPlacement }: Props = $props();

	// Get current state for this title
	let currentUserState = $derived($userStateStore.find((s) => s.titleId === title.id));
	let currentState = $derived<TitleState>(currentUserState?.state ?? 'unrated');

	// Check if title is on any shelf
	let shelfPresence = $derived(getTitleShelfPresence(title.id, $shelvesStore));
	let isOnShelf = $derived(shelfPresence.length > 0);

	// Placement label (only shown when shelved)
	let placementLabel = $derived(isOnShelf ? 'Refine placement' : 'Place on my shelf');

	// Watchlist state
	let isOnWatchlist = $derived(currentUserState?.watchlist === true);

	// Warning dialog state
	let showWarning = $state(false);
	let pendingOutcome = $state<DiscoveryOutcome | null>(null);

	// Remove confirmation state
	let showRemoveConfirm = $state(false);

	// Note state
	let currentNote = $derived(currentUserState?.note ?? null);
	let hasNote = $derived(currentNote !== null && currentNote !== '');
	let isEditingNote = $state(false);
	let noteInput = $state('');

	// Shelf selection state
	let isSelectingShelf = $state(false);
	let visibleShelves = $derived(
		$shelvesStore.filter((s) => s.id !== 'greatest' || isGreatestVisible($uiStateStore))
	);

	function startNoteEdit() {
		noteInput = currentNote ?? '';
		isEditingNote = true;
	}

	function cancelNoteEdit() {
		isEditingNote = false;
		noteInput = '';
	}

	function saveNote() {
		updateNote(title.id, noteInput);
		isEditingNote = false;
		noteInput = '';
	}

	function clearNote() {
		updateNote(title.id, null);
		isEditingNote = false;
		noteInput = '';
	}

	function truncateNote(note: string, maxLen: number = 60): string {
		if (note.length <= maxLen) return note;
		return note.slice(0, maxLen).trim() + '…';
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}

	function handleRemoveClick() {
		showRemoveConfirm = true;
	}

	function confirmRemove() {
		// Remove from all shelves
		const delta = createShelfRemovalDelta(title.id, $shelvesStore);
		for (const change of delta.shelfChanges) {
			shelvesStore.update((shelves) =>
				shelves.map((s) => s.id === change.shelfId ? { ...s, orderedTitleIds: change.orderedTitleIds, updatedAt: Date.now() } : s)
			);
		}

		// Reset to unrated (as if never seen)
		userStateStore.update((states) => states.filter((s) => s.titleId !== title.id));

		showRemoveConfirm = false;
		onclose();
	}

	function cancelRemove() {
		showRemoveConfirm = false;
	}

	function handleDiscoveryOutcome(outcome: DiscoveryOutcome) {
		if (requiresRemovalWarning(currentState, outcome, title.id, $shelvesStore)) {
			pendingOutcome = outcome;
			showWarning = true;
			return;
		}

		applyOutcome(outcome, false);
	}

	function applyOutcome(outcome: DiscoveryOutcome, removeFromShelves: boolean) {
		if (removeFromShelves) {
			// Remove from all shelves
			const delta = createShelfRemovalDelta(title.id, $shelvesStore);
			for (const change of delta.shelfChanges) {
				shelvesStore.update((shelves) =>
					shelves.map((s) => s.id === change.shelfId ? { ...s, orderedTitleIds: change.orderedTitleIds, updatedAt: Date.now() } : s)
				);
			}
		}
		applyDiscoveryOutcome(title.id, outcome);
	}

	function confirmWarning() {
		if (pendingOutcome) {
			applyOutcome(pendingOutcome, true);
		}
		showWarning = false;
		pendingOutcome = null;
	}

	function cancelWarning() {
		showWarning = false;
		pendingOutcome = null;
	}

	function handlePlacement() {
		if (visibleShelves.length === 1) {
			handleShelfSelect(visibleShelves[0].id);
		} else {
			isSelectingShelf = true;
		}
	}

	function handleShelfSelect(shelfId: ShelfId) {
		if (onStartPlacement) {
			onStartPlacement(title.id, shelfId);
		}
		onclose();
	}

	function handleWatchlistToggle() {
		if (isOnWatchlist) {
			removeFromWatchlist(title.id);
		} else {
			addToWatchlist(title.id);
		}
	}

	function getStateLabel(state: TitleState): string {
		switch (state) {
			case 'shelved':
				return 'On shelf';
			case 'rejected_seen':
				return 'Seen (not on shelf)';
			case 'rejected_unseen':
				return 'Not seen';
			case 'watchlist':
				return 'Saved';
			case 'unrated':
				return 'Unknown';
		}
	}
</script>

{#if showWarning}
	<SeenStateWarningDialog
		titleName={title.name}
		onconfirm={confirmWarning}
		oncancel={cancelWarning}
	/>
{:else if showRemoveConfirm}
	<!-- Remove confirmation bottom sheet -->
	<div
		class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
		role="button"
		tabindex="-1"
		onclick={cancelRemove}
		onkeydown={(e) => e.key === 'Escape' && cancelRemove()}
		transition:fade={{ duration: 150 }}
	>
		<div
			class="w-full max-w-md rounded-t-2xl bg-surface p-6 shadow-xl border-t border-x border-border"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<h3 class="font-medium text-text text-lg mb-2">Remove from shelf?</h3>
			<p class="text-sm text-muted mb-6">
				"{title.name}" will be removed from your shelf and rankings. It may appear in discovery again later.
			</p>
			<div class="flex gap-3">
				<button
					class="flex-1 rounded-lg bg-bg border border-border py-3 text-sm text-muted transition-colors hover:text-text"
					onclick={cancelRemove}
				>
					Cancel
				</button>
				<button
					class="flex-1 rounded-lg bg-accent text-bg py-3 text-sm font-medium transition-colors hover:bg-accent/90"
					onclick={confirmRemove}
				>
					Remove
				</button>
			</div>
		</div>
	</div>
{:else}
	<div
		class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
		role="button"
		tabindex="-1"
		onclick={onclose}
		onkeydown={handleKeydown}
		transition:fade={{ duration: 150 }}
	>
		<div
			class="w-full max-w-md rounded-t-2xl bg-surface p-6 shadow-xl border-t border-x border-border"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<!-- Header -->
			<div class="mb-6">
				<h3 class="font-medium text-text text-lg">{title.name}</h3>
				<div class="flex items-center gap-2 mt-1">
					<span class="text-sm text-muted">{title.year}</span>
					{#if currentState !== 'unrated'}
						<span class="text-faint">·</span>
						<span class="text-sm text-muted">{getStateLabel(currentState)}</span>
					{/if}
				</div>
			</div>

			<!-- STATUS section (only show Remove for shelved items) -->
			{#if currentState === 'shelved'}
				<div class="mb-6">
					<p class="text-[10px] font-semibold text-faint uppercase tracking-[0.1em] mb-3">Status</p>
					<button
						class="w-full flex items-center justify-between rounded-lg bg-bg border border-border px-4 py-3 text-sm transition-colors hover:border-accent"
						onclick={handleRemoveClick}
					>
						<span class="text-text">On shelf</span>
						<span class="text-muted">Remove</span>
					</button>
				</div>
			{/if}

			<!-- ACTIONS section -->
			<div class="mb-6">
				<p class="text-[10px] font-semibold text-faint uppercase tracking-[0.1em] mb-3">Actions</p>
				<div class="space-y-2">
					{#if currentState === 'shelved' || currentState === 'rejected_seen'}
						<!-- Primary: Refine placement -->
						{#if isSelectingShelf}
							<div class="flex gap-2">
								{#each visibleShelves as shelf}
									<button
										class="flex-1 rounded-lg bg-accent text-bg py-3 text-sm font-medium transition-colors hover:bg-accent/90"
										onclick={() => handleShelfSelect(shelf.id)}
									>
										{shelf.name}
									</button>
								{/each}
							</div>
						{:else}
							<button
								class="w-full rounded-lg bg-accent text-bg py-3 text-sm font-medium transition-colors hover:bg-accent/90"
								onclick={handlePlacement}
							>
								{placementLabel}
							</button>
						{/if}
					{:else}
						<!-- Primary: Watchlist (stays filled, text toggles) -->
						<button
							class="w-full flex items-center justify-between rounded-lg bg-accent text-bg px-4 py-3 text-sm font-medium transition-colors hover:bg-accent/90"
							onclick={handleWatchlistToggle}
						>
							<span>Saved</span>
							<span class="opacity-80">{isOnWatchlist ? 'Added ✓' : 'Add'}</span>
						</button>
					{/if}

					<!-- Secondary: Quick thought -->
					{#if isEditingNote}
						<div class="rounded-lg bg-bg border border-border p-4">
							<label for="note-input" class="block text-xs text-faint mb-2">Quick thought</label>
							<input
								id="note-input"
								type="text"
								class="w-full bg-surface border border-border rounded-lg px-3 py-2 text-sm text-text placeholder:text-faint focus:outline-none focus:border-accent"
								placeholder="What stuck with you?"
								maxlength={NOTE_MAX_LENGTH}
								bind:value={noteInput}
							/>
							{#if noteInput.length >= NOTE_CHAR_WARNING_THRESHOLD}
								<p class="text-xs text-faint mt-1 text-right">{noteInput.length}/{NOTE_MAX_LENGTH}</p>
							{/if}
							<div class="flex items-center gap-2 mt-3">
								<button
									class="flex-1 rounded-lg bg-accent text-bg py-2 text-sm font-medium transition-colors hover:bg-accent/90"
									onclick={saveNote}
								>
									Save
								</button>
								<button
									class="flex-1 rounded-lg bg-surface border border-border py-2 text-sm text-muted transition-colors hover:text-text"
									onclick={cancelNoteEdit}
								>
									Cancel
								</button>
							</div>
							{#if hasNote}
								<button
									class="w-full mt-2 text-xs text-faint hover:text-muted transition-colors"
									onclick={clearNote}
								>
									Clear note
								</button>
							{/if}
						</div>
					{:else}
						<button
							class="w-full rounded-lg bg-bg border border-border px-4 py-2.5 text-sm text-left text-muted transition-colors hover:border-accent hover:text-text"
							onclick={startNoteEdit}
						>
							<span>{hasNote ? 'Edit quick thought…' : 'Add quick thought…'}</span>
							{#if hasNote && currentNote}
								<p class="text-xs text-faint mt-1">{truncateNote(currentNote)}</p>
							{/if}
						</button>
					{/if}
				</div>
			</div>

			<!-- Done (lowest priority) -->
			<button
				class="w-full py-2 text-sm text-faint hover:text-muted transition-colors"
				onclick={onclose}
			>
				Done
			</button>
		</div>
	</div>
{/if}
