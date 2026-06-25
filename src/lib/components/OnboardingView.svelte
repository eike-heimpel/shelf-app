<script lang="ts">
	import { goto } from '$app/navigation';
	import { storage } from '$lib/storage';
	import {
		validateExportSchema,
		transformToInternalState,
		applyImport,
		migrate
	} from '$lib/transfer';
	import type { ExportSchema } from '$lib/transfer';
	import HowItWorksSheet from './HowItWorksSheet.svelte';
	import Toast from './Toast.svelte';
	import { toastStore } from '$lib/stores/toast';
	import PrivacyText from './PrivacyText.svelte';
	import TitleSearchOverlay from './TitleSearchOverlay.svelte';
	import ComparisonCard from './ComparisonCard.svelte';
	import FramingHintModal from './FramingHintModal.svelte';
	import { applyDiscoveryOutcome } from '$lib/stores/user';
	import { markFavoritesFrameSeen } from '$lib/stores/ui';
	import type { Title } from '$lib/types';
	import { fade, fly } from 'svelte/transition';

	interface Props {
		onComplete: () => void;
	}

	let { onComplete }: Props = $props();

	// Step tracking
	type OnboardingStep = 'welcome' | 'add-movies' | 'comparison' | 'explainer';
	let currentStep = $state<OnboardingStep>('welcome');

	// Movies added during onboarding
	let addedMovies = $state<Title[]>([]);

	// Search overlay state
	let showSearch = $state(false);

	let showHowItWorks = $state(false);
	let showPrivacy = $state(false);
	let showRestoreModal = $state(false);
	let showReplaceConfirm = $state(false);
	let importError = $state('');
	let pendingImportData: ExportSchema | null = null;

	function handleGetStarted() {
		currentStep = 'add-movies';
	}

	function handleAddMovie(title: Title) {
		// Check if already added
		if (addedMovies.some(m => m.id === title.id)) {
			showSearch = false;
			return;
		}

		addedMovies = [...addedMovies, title];
		showSearch = false;

		// Mark as shelved immediately
		applyDiscoveryOutcome(title.id, 'shelved');

		// Note: With 2 movies, we wait for user to click Continue
	}

	function handleRemoveMovie(titleId: string) {
		addedMovies = addedMovies.filter(t => t.id !== titleId);
	}

	function handleContinueToComparison() {
		if (addedMovies.length >= 2) {
			currentStep = 'comparison';
		}
	}

	function handleClearPicks() {
		// Remove from shelf state
		for (const movie of addedMovies) {
			applyDiscoveryOutcome(movie.id, 'rejected_unseen', true);
		}
		addedMovies = [];
	}

	function handleComparisonResult(_winnerId: string) {
		// For onboarding, we just need one comparison to show the user how it works
		// The actual result doesn't need to be recorded to the rating system
		currentStep = 'explainer';
	}

	function handleExplainerDismiss() {
		markFavoritesFrameSeen();
		onComplete();
		goto('/session');
	}

	function openRestoreModal() {
		importError = '';
		showRestoreModal = true;
	}

	function closeRestoreModal() {
		showRestoreModal = false;
		importError = '';
		pendingImportData = null;
	}

	async function handleFileSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		importError = '';

		const reader = new FileReader();
		reader.onload = async (e) => {
			try {
				const data = JSON.parse(e.target?.result as string);
				const validation = validateExportSchema(data);

				if (!validation.valid) {
					importError = "Couldn't read that file.";
					return;
				}

				const migrationResult = migrate(data);
				pendingImportData = migrationResult.data;

				const existingData = await storage.get<unknown[]>('shelf_user_state');
				if (existingData && existingData.length > 0) {
					showRestoreModal = false;
					showReplaceConfirm = true;
				} else {
					await performImport();
				}
			} catch {
				importError = "Couldn't read that file.";
			}
		};
		reader.readAsText(file);

		input.value = '';
	}

	async function performImport() {
		if (!pendingImportData) return;

		try {
			const internalState = transformToInternalState(pendingImportData);
			await applyImport(internalState);
			showRestoreModal = false;
			showReplaceConfirm = false;
			toastStore.show({ message: 'Backup restored' });
			setTimeout(() => {
				window.location.href = '/';
			}, 1500);
		} catch {
			importError = "Couldn't read that file.";
			showReplaceConfirm = false;
			showRestoreModal = true;
		}
	}

	function cancelReplace() {
		showReplaceConfirm = false;
		pendingImportData = null;
	}
</script>

{#if currentStep === 'welcome'}
	<!-- STEP 1: Welcome -->
	<div
		class="flex min-h-screen flex-col bg-bg px-6 py-8 text-center"
		style="padding-top: calc(env(safe-area-inset-top, 0px) + 2rem); padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 2rem);"
		in:fly={{ y: 20, duration: 300, delay: 100 }}
		out:fade={{ duration: 150 }}>
		<header class="mb-12 flex flex-col items-center space-y-2">
			<p class="text-xs font-medium uppercase tracking-widest text-muted/50">
				Private. Stored on this device.
			</p>
		</header>

		<main class="flex flex-1 flex-col items-center justify-center space-y-12">
			<div class="mx-auto space-y-4">
				<p class="text-xs font-medium uppercase tracking-widest text-muted">Welcome to The Shelf</p>
				<h1 class="text-3xl font-serif font-medium leading-tight text-text">
					Build your shelf,<br />one honest choice at a time.
				</h1>
				<p class="text-lg text-muted">Short sessions. Long taste.</p>
				<p class="text-xs uppercase tracking-wide text-muted/60 pt-2">Currently: Movies</p>
				<div class="mx-auto max-w-xs pt-2">
					<p class="text-sm text-text/80">
						Nothing here is final. Your shelf takes shape over time.
					</p>
				</div>
			</div>

			<div class="space-y-3">
				<button
					onclick={handleGetStarted}
					class="w-full max-w-sm rounded-2xl bg-accent py-4 text-lg font-medium text-white shadow-soft transition-all hover:bg-opacity-90 active:scale-[0.98]"
				>
					Get Started
				</button>
				<button
					onclick={openRestoreModal}
					class="text-sm text-muted hover:text-text underline decoration-transparent hover:decoration-text transition-all"
				>
					Restore from backup
				</button>
			</div>
		</main>

		<footer class="mt-12 flex justify-center space-x-6 text-sm text-muted">
			<button onclick={() => (showHowItWorks = !showHowItWorks)} class="hover:text-text underline decoration-transparent hover:decoration-text transition-all">How it works</button>
			<button onclick={() => (showPrivacy = !showPrivacy)} class="hover:text-text underline decoration-transparent hover:decoration-text transition-all">Data & privacy</button>
		</footer>

		{#if showHowItWorks}
			<HowItWorksSheet onclose={() => showHowItWorks = false} />
		{/if}

		{#if showPrivacy}
			<div class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop" role="button" tabindex="-1" onclick={() => showPrivacy = false} onkeydown={(e) => e.key === 'Escape' && (showPrivacy = false)}>
				<div class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl" role="dialog" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
					<h3 class="font-medium text-text mb-2">Data & Privacy</h3>
					<div class="mb-4">
						<PrivacyText />
					</div>
					<button class="mt-4 w-full rounded-lg bg-bg border border-border py-2 text-sm text-text hover:bg-surface transition-colors" onclick={() => showPrivacy = false}>Close</button>
				</div>
			</div>
		{/if}
	</div>

{:else if currentStep === 'add-movies'}
	<!-- STEP 1: Add Movies to Shelf -->
	<div
		class="flex min-h-screen flex-col bg-bg px-6 py-8"
		style="padding-top: calc(env(safe-area-inset-top, 0px) + 2rem); padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 2rem);"
		in:fly={{ y: 20, duration: 300, delay: 100 }}
		out:fade={{ duration: 150 }}>
		<header class="mb-8">
			<p class="text-xs font-medium uppercase tracking-widest text-muted mb-2">Step 1 of 3</p>
			<h1 class="text-2xl font-serif font-medium text-text">
				Add 2 movies to your shelf
			</h1>
			<p class="text-sm text-muted mt-2">
				Pick any two you've seen that belong on your shelf. We'll use them to start your first comparisons.
			</p>
		</header>

		<div class="flex-1 space-y-3">
			{#each addedMovies as movie}
				<div class="flex items-center justify-between rounded-xl bg-surface p-4 border border-border">
					<div>
						<p class="font-medium text-text">{movie.name}</p>
						{#if movie.year}
							<p class="text-sm text-muted">{movie.year}</p>
						{/if}
					</div>
					<button
						onclick={() => handleRemoveMovie(movie.id)}
						class="text-muted hover:text-text p-2"
						aria-label="Remove"
					>
						<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
							<path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
						</svg>
					</button>
				</div>
			{/each}

			{#if addedMovies.length < 2}
				<button
					onclick={() => showSearch = true}
					class="w-full rounded-xl border-2 border-dashed border-border p-4 text-muted hover:border-text hover:text-text transition-colors"
				>
					+ Add movie {addedMovies.length + 1} of 2
				</button>
			{:else}
				<button
					onclick={handleClearPicks}
					class="text-sm text-muted hover:text-text underline decoration-transparent hover:decoration-text transition-all"
				>
					Change picks
				</button>
			{/if}
		</div>

		<div class="mt-auto pt-6 flex flex-col items-center space-y-2">
			<button
				onclick={handleContinueToComparison}
				disabled={addedMovies.length < 2}
				class="w-full max-w-sm rounded-2xl bg-accent py-4 text-lg font-medium text-white shadow-soft transition-all hover:bg-opacity-90 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
			>
				Continue
			</button>
			<p class="text-xs text-muted">
				{#if addedMovies.length === 0}
					Add 2 to continue.
				{:else if addedMovies.length === 1}
					Add one more.
				{:else}
					Ready.
				{/if}
			</p>
		</div>
	</div>

	{#if showSearch}
		<TitleSearchOverlay
			onselect={handleAddMovie}
			onclose={() => showSearch = false}
			directAdd={true}
		/>
	{/if}

{:else if currentStep === 'comparison'}
	<!-- STEP 3: Comparison -->
	<div
		class="flex min-h-screen flex-col bg-bg"
		in:fly={{ y: 20, duration: 300, delay: 100 }}
		out:fade={{ duration: 150 }}
	>
		<header class="px-6 py-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
			<p class="text-xs font-medium uppercase tracking-widest text-muted">Step 2 of 3</p>
		</header>

		<main class="flex-1 flex flex-col justify-center px-6">
			<ComparisonCard
				titleA={addedMovies[0]}
				titleB={addedMovies[1]}
				shelfId="favorites"
				onResult={handleComparisonResult}
			/>
		</main>
	</div>

{:else if currentStep === 'explainer'}
	<!-- STEP 4: Explainer -->
	<FramingHintModal
		shelf="favorites"
		onDismiss={handleExplainerDismiss}
	/>
{/if}

<!-- Modals that can appear in welcome step -->
{#if showRestoreModal}
	<div
		class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
		role="button"
		tabindex="-1"
		onclick={closeRestoreModal}
		onkeydown={(e) => e.key === 'Escape' && closeRestoreModal()}
	>
		<div
			class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<h3 class="font-medium text-text mb-2">Restore from backup</h3>
			<p class="text-sm text-muted mb-6">
				Choose a Shelf backup file to restore your data on this device.
			</p>

			{#if importError}
				<div class="mb-4 space-y-2">
					<p class="text-sm text-red-600 dark:text-red-400">{importError}</p>
					<p class="text-sm text-muted">Try another backup.</p>
				</div>
			{/if}

			<div class="flex flex-col gap-3">
				<label
					class="block w-full cursor-pointer rounded-lg bg-accent py-3 text-center font-medium text-white hover:bg-opacity-90 active:scale-[0.98] transition-all"
				>
					Choose file
					<input
						type="file"
						accept=".json"
						onchange={handleFileSelect}
						class="hidden"
					/>
				</label>
				<button
					onclick={closeRestoreModal}
					class="w-full rounded-lg bg-bg border border-border py-2 text-sm text-text hover:bg-surface transition-colors"
				>
					Cancel
				</button>
			</div>
		</div>
	</div>
{/if}

{#if showReplaceConfirm}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 backdrop-blur-sm p-6"
		role="button"
		tabindex="-1"
		onclick={cancelReplace}
		onkeydown={(e) => e.key === 'Escape' && cancelReplace()}
	>
		<div
			class="max-w-xs rounded-2xl bg-surface p-6 shadow-xl border border-border"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
		>
			<h3 class="font-medium text-text mb-2">Replace current data?</h3>
			<p class="text-sm text-muted mb-6">
				This will overwrite the data on this device. Your backup file won't be changed.
			</p>
			<div class="flex gap-3">
				<button
					onclick={cancelReplace}
					class="flex-1 rounded-lg bg-bg border border-border py-2 text-sm text-text hover:bg-surface"
				>
					Cancel
				</button>
				<button
					onclick={performImport}
					class="flex-1 rounded-lg bg-accent py-2 text-sm font-medium text-white hover:bg-opacity-90"
				>
					Replace
				</button>
			</div>
		</div>
	</div>
{/if}

<Toast />
