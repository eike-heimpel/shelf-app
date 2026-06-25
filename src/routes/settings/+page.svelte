<script lang="ts">
	import { storage } from '$lib/storage';
	import HowItWorksSheet from '$lib/components/HowItWorksSheet.svelte';
	import OnlineSearchDisclosure from '$lib/components/OnlineSearchDisclosure.svelte';
	import PrivacyText from '$lib/components/PrivacyText.svelte';
	import { createExport, validateExportSchema, transformToInternalState, applyImport, migrate } from '$lib/transfer';
	import type { ExportSchema } from '$lib/transfer';
	import { uiStateStore, enableGreatest, hideGreatest, isGreatestVisible } from '$lib/stores/ui';
	import { onlineSearchEnabledStore, hasAcceptedOnlineSearchDisclosureStore } from '$lib/stores/user';
	import { goto } from '$app/navigation';
	import { shareFile, canNativeShare } from '$lib/share';

	let showHowItWorks = $state(false);
	let showOnlineSearchDisclosure = $state(false);
	let importError = $state('');
	let importWarning = $state('');
	let showImportConfirm = $state(false);
	let pendingImportData: ExportSchema | null = null;
	let pendingFileName = $state('');
	let showDeleteConfirm = $state(false);
	let deleteConfirmText = $state('');
	let showGreatestDisableConfirm = $state(false);

	// Greatest visibility state
	let greatestEligible = $derived($uiStateStore.greatestEligible);
	let greatestVisible = $derived(isGreatestVisible($uiStateStore));

	function openDeleteConfirm() {
		showDeleteConfirm = true;
		deleteConfirmText = '';
	}

	function closeDeleteConfirm() {
		showDeleteConfirm = false;
		deleteConfirmText = '';
	}

	async function handleResetData() {
		if (deleteConfirmText !== 'DELETE') return;

		await storage.reset();
		window.location.href = '/';
	}

	async function handleExport() {
		const exportData = createExport();
		const json = JSON.stringify(exportData, null, 2);
		const now = new Date();
		const dateStr = now.toISOString().slice(0, 10);
		const timeStr = now.toISOString().slice(11, 16).replace(':', '');
		const filename = `shelf-backup-${dateStr}-${timeStr}.json`;

		if (canNativeShare()) {
			const shared = await shareFile(filename, json);
			if (shared) return;
		}

		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	function handleFileSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		importError = '';
		importWarning = '';
		pendingFileName = file.name;

		const reader = new FileReader();
		reader.onload = (e) => {
			try {
				const data = JSON.parse(e.target?.result as string);
				const validation = validateExportSchema(data);

				if (!validation.valid) {
					importError = validation.errors.join('\n');
					pendingImportData = null;
					return;
				}

				const migrationResult = migrate(data);
				if (migrationResult.migrated) {
					importWarning = `Backup from older version (v${migrationResult.fromVersion}) will be upgraded.`;
				}

				pendingImportData = migrationResult.data;
				showImportConfirm = true;
			} catch (err) {
				importError = err instanceof Error ? err.message : 'Invalid JSON file';
				pendingImportData = null;
			}
		};
		reader.readAsText(file);

		// Reset the input so the same file can be selected again
		input.value = '';
	}

	async function confirmImport() {
		if (!pendingImportData) return;

		try {
			const internalState = transformToInternalState(pendingImportData);
			await applyImport(internalState);
			window.location.href = '/';
		} catch (err) {
			importError = err instanceof Error ? err.message : 'Import failed';
			showImportConfirm = false;
			pendingImportData = null;
		}
	}

	function cancelImport() {
		showImportConfirm = false;
		pendingImportData = null;
		pendingFileName = '';
		importWarning = '';
	}

	function handleEnableGreatest() {
		enableGreatest();
		goto('/');
	}

	function handleDisableGreatest() {
		showGreatestDisableConfirm = true;
	}

	function confirmDisableGreatest() {
		hideGreatest();
		showGreatestDisableConfirm = false;
	}

	function cancelDisableGreatest() {
		showGreatestDisableConfirm = false;
	}

	function toggleOnlineSearch() {
		const currentlyEnabled = $onlineSearchEnabledStore;
		const hasAccepted = $hasAcceptedOnlineSearchDisclosureStore;

		if (!currentlyEnabled && !hasAccepted) {
			// User is enabling for first time - show disclosure
			showOnlineSearchDisclosure = true;
		} else {
			// Either already accepted or just toggling off
			onlineSearchEnabledStore.set(!currentlyEnabled);
		}
	}

	function handleAcceptOnlineSearch() {
		hasAcceptedOnlineSearchDisclosureStore.set(true);
		onlineSearchEnabledStore.set(true);
		showOnlineSearchDisclosure = false;
	}

	function handleDeclineOnlineSearch() {
		// Keep both false
		showOnlineSearchDisclosure = false;
	}
</script>

<div class="min-h-screen bg-bg pb-32">
	<header class="sticky top-0 z-10 border-b border-border bg-bg/95 backdrop-blur-sm px-4 py-4" style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);">
		<div class="mx-auto flex max-w-md items-center space-x-4">
			<a href="/" class="text-muted hover:text-text" aria-label="Back to home">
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
			<h1 class="text-xl font-bold text-text">Settings</h1>
		</div>
	</header>

	<main class="mx-auto max-w-md space-y-12 px-4 py-8">
		<!-- Shelves (only show if Greatest is eligible) -->
		{#if greatestEligible}
		<section class="space-y-4">
			<h2 class="text-lg font-bold text-text">Shelves</h2>

			<!-- Greatest enable/disable -->
				<div class="rounded-xl border border-border bg-surface/50 p-4">
					<div class="flex items-center justify-between">
						<div>
							<div class="font-medium text-text">Greatest</div>
							<div class="text-sm text-muted">A separate shelf for what you most respect.</div>
						</div>
						{#if greatestVisible}
							<button
								onclick={handleDisableGreatest}
								class="rounded-lg border border-border bg-bg px-4 py-2 text-sm font-medium text-muted hover:text-text"
							>
								Disable
							</button>
						{:else}
							<button
								onclick={handleEnableGreatest}
								class="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-opacity-90"
							>
								Enable
							</button>
						{/if}
					</div>
				</div>
		</section>
		{/if}

		<!-- Data & Privacy -->
		<section class="space-y-4">
			<h2 class="text-lg font-bold text-text">Data & Privacy</h2>
			<div class="rounded-xl border border-border bg-surface/50 p-4">
				<PrivacyText />
			</div>

			<!-- Online Search Toggle -->
			<div class="rounded-xl border border-border bg-surface/50 p-4">
				<div class="flex items-center justify-between gap-4">
					<div class="flex-1 min-w-0">
						<div class="font-medium text-text">Online search</div>
						<div class="text-sm text-muted">Search our catalog for movies not in the local database.</div>
					</div>
					<button
						onclick={toggleOnlineSearch}
						class="relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 {$onlineSearchEnabledStore ? 'bg-accent' : 'bg-border'}"
						role="switch"
						aria-checked={$onlineSearchEnabledStore}
						aria-label="Toggle online search"
					>
						<span
							class="inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform {$onlineSearchEnabledStore ? 'translate-x-6' : 'translate-x-1'}"
						></span>
					</button>
				</div>
			</div>
		</section>

		<!-- Data Management -->
		<section class="space-y-4">
			<h2 class="text-lg font-bold text-text">Data Management</h2>

			<div class="space-y-4 rounded-xl border border-border bg-surface/50 p-4">
				<p class="text-sm text-muted">Download a backup of your data.</p>
				<button
					onclick={handleExport}
					class="w-full rounded-lg border border-border bg-bg py-2 font-bold text-text hover:bg-surface"
				>
					Export Data
				</button>
			</div>

			<div class="space-y-4 rounded-xl border border-border bg-surface/50 p-4">
				<p class="text-sm text-muted">Restore from a backup file.</p>
				<label
					class="block w-full cursor-pointer rounded-lg border border-border bg-bg py-2 text-center font-bold text-text hover:bg-surface"
				>
					Import Data
					<input
						type="file"
						accept=".json"
						onchange={handleFileSelect}
						class="hidden"
					/>
				</label>
				{#if importError}
					<p class="text-sm text-red-600 dark:text-red-400 whitespace-pre-wrap">{importError}</p>
				{/if}
			</div>

			<button
				onclick={openDeleteConfirm}
				class="w-full rounded-xl border border-border bg-surface/50 p-4 text-left text-sm text-muted hover:text-text hover:border-accent transition-colors flex items-center gap-2"
			>
				<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="h-4 w-4">
					<path stroke-linecap="round" stroke-linejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
				</svg>
				Delete all data
			</button>
		</section>

		<!-- Help -->
		<section class="space-y-4">
			<h2 class="text-lg font-bold text-text">Help</h2>
			<button
				onclick={() => showHowItWorks = true}
				class="w-full rounded-xl border border-border bg-surface/50 p-4 text-left text-sm text-muted hover:text-text hover:border-accent transition-colors"
			>
				How it works
			</button>
		</section>

        <section class="text-center">
            <p class="text-xs text-faint">Shelf v0.2.0</p>
        </section>
	</main>

	{#if showHowItWorks}
		<HowItWorksSheet onclose={() => showHowItWorks = false} />
	{/if}

	{#if showOnlineSearchDisclosure}
		<OnlineSearchDisclosure
			onAccept={handleAcceptOnlineSearch}
			onManualAdd={handleDeclineOnlineSearch}
		/>
	{/if}

	{#if showImportConfirm}
		<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
			<div class="w-full max-w-sm rounded-xl bg-bg p-6 shadow-xl">
				<h3 class="mb-4 text-lg font-bold text-text">Import Backup</h3>
				<p class="mb-2 text-sm text-muted">
					This will replace all your current data with the contents of:
				</p>
				<p class="mb-4 text-sm font-medium text-text">{pendingFileName}</p>
				<p class="mb-6 text-sm text-muted">
					Your existing shelves, history, and custom titles will be lost. This cannot be undone.
				</p>
				<div class="flex gap-3">
					<button
						onclick={cancelImport}
						class="flex-1 rounded-lg border border-border bg-bg py-2 font-bold text-text hover:bg-surface"
					>
						Cancel
					</button>
					<button
						onclick={confirmImport}
						class="flex-1 rounded-lg bg-text py-2 font-bold text-bg"
					>
						Import
					</button>
				</div>
			</div>
		</div>
	{/if}

	{#if showDeleteConfirm}
		<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
			<div class="w-full max-w-sm rounded-xl bg-bg p-6 shadow-xl border-2 border-red-500">
				<div class="mb-4 flex items-center gap-3">
					<div class="rounded-full bg-red-100 p-2 dark:bg-red-900/30">
						<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="h-6 w-6 text-red-600 dark:text-red-400">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
						</svg>
					</div>
					<h3 class="text-lg font-bold text-red-600 dark:text-red-400">Delete All Data</h3>
				</div>

				<p class="mb-4 text-sm text-text font-medium">
					This will permanently delete:
				</p>
				<ul class="mb-4 space-y-1 text-sm text-muted list-disc list-inside">
					<li>All your shelves and rankings</li>
					<li>Your entire session history</li>
					<li>Custom titles you've added</li>
					<li>All preferences and settings</li>
				</ul>
				<p class="mb-6 text-sm font-bold text-red-600 dark:text-red-400">
					This action cannot be undone.
				</p>

				<div class="mb-6">
					<label for="delete-confirm" class="mb-2 block text-sm font-medium text-text">
						Type <span class="font-mono font-bold">DELETE</span> to confirm:
					</label>
					<input
						id="delete-confirm"
						type="text"
						bind:value={deleteConfirmText}
						placeholder="DELETE"
						class="w-full rounded-lg border border-border bg-surface px-4 py-2 text-text placeholder:text-muted/50 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
					/>
				</div>

				<div class="flex gap-3">
					<button
						onclick={closeDeleteConfirm}
						class="flex-1 rounded-lg border border-border bg-bg py-2 font-bold text-text hover:bg-surface"
					>
						Cancel
					</button>
					<button
						onclick={handleResetData}
						disabled={deleteConfirmText !== 'DELETE'}
						class="flex-1 rounded-lg bg-red-600 py-2 font-bold text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-red-700 dark:hover:bg-red-800"
					>
						Delete Everything
					</button>
				</div>
			</div>
		</div>
	{/if}

	{#if showGreatestDisableConfirm}
		<div
			class="fixed inset-0 z-40 flex items-end justify-center sheet-backdrop"
			role="button"
			tabindex="-1"
			onclick={cancelDisableGreatest}
			onkeydown={(e) => e.key === 'Escape' && cancelDisableGreatest()}
		>
			<div
				class="w-full max-w-md rounded-t-2xl border-t border-x border-border bg-surface p-6 shadow-xl"
				role="dialog"
				aria-modal="true"
				tabindex="-1"
				onclick={(e) => e.stopPropagation()}
				onkeydown={(e) => e.stopPropagation()}
			>
				<h3 class="mb-4 text-lg font-medium text-text">Hide Greatest?</h3>
				<p class="mb-6 text-sm text-muted">
					Your Greatest data stays saved. You can enable it again anytime.
				</p>
				<div class="flex gap-3">
					<button
						onclick={cancelDisableGreatest}
						class="flex-1 rounded-lg border border-border bg-bg py-2.5 text-sm text-muted hover:text-text transition-colors"
					>
						Cancel
					</button>
					<button
						onclick={confirmDisableGreatest}
						class="flex-1 rounded-lg bg-accent py-2.5 text-sm font-medium text-white hover:bg-opacity-90 active:scale-[0.98]"
					>
						Hide
					</button>
				</div>
			</div>
		</div>
	{/if}
</div>
