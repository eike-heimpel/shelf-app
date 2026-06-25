<script lang="ts">
	import type { Title, DiscoveryOutcome } from '$lib/types';
	import { lightImpact } from '$lib/haptics';

	interface Props {
		title: Title;
		onResult: (outcome: DiscoveryOutcome) => void;
		isCommitting?: boolean;
		committedChoice?: DiscoveryOutcome | null;
	}

	let { title, onResult, isCommitting = false, committedChoice = null }: Props = $props();

	function handleChoice(outcome: DiscoveryOutcome) {
		if (isCommitting) return;
		lightImpact();
		onResult(outcome);
	}

	// Common button styles
	const baseButtonClass = "w-full rounded-xl border-2 border-border bg-transparent px-4 py-4 text-base font-medium text-text transition-all duration-150 hover:border-text active:scale-[0.98]";

	function getButtonClass(outcome: DiscoveryOutcome): string {
		let classes = baseButtonClass;
		if (committedChoice === outcome) {
			classes += ' ring-2 ring-offset-2 ring-accent scale-[1.02]';
		}
		if (isCommitting && committedChoice !== outcome) {
			classes += ' opacity-40';
		}
		return classes;
	}
</script>

<div class="flex h-full flex-col items-center p-4 text-center">
	<!-- Above midline: title + question + seen section -->
	<div class="flex-1 flex flex-col justify-end w-full max-w-sm">
		<div class="mb-6">
			<h1 class="text-3xl font-bold text-text">{title.name}</h1>
			<p class="text-lg font-medium text-muted mt-1">{title.year ?? '\u00A0'}</p>
		</div>
		<div class="space-y-2">
			<p class="text-xs font-bold uppercase tracking-widest text-muted">
				I've seen this
			</p>
			<div class="flex gap-2">
				<button
					onclick={() => handleChoice('shelved')}
					disabled={isCommitting}
					class={getButtonClass('shelved')}
				>
					Add to shelf
				</button>
				<button
					onclick={() => handleChoice('rejected_seen')}
					disabled={isCommitting}
					class={getButtonClass('rejected_seen')}
				>
					Don't add
				</button>
			</div>
		</div>
	</div>

	<!-- Divider -->
	<div class="h-12 shrink-0 flex items-center justify-center w-full max-w-sm">
		<div class="h-px w-16 bg-border"></div>
	</div>

	<!-- Below divider: save/skip section -->
	<div class="flex-1 flex flex-col items-center w-full max-w-sm">
		<div class="flex flex-col items-center gap-2 w-[calc(50%-0.25rem)]">
			<button
				onclick={() => handleChoice('watchlist')}
				disabled={isCommitting}
				class={getButtonClass('watchlist')}
			>
				Save for later
			</button>
			<button
				onclick={() => handleChoice('rejected_unseen')}
				disabled={isCommitting}
				class={getButtonClass('rejected_unseen')}
			>
				Skip
			</button>
		</div>
	</div>
</div>
