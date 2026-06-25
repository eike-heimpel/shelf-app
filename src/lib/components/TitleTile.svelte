<script lang="ts">
	import type { Title, TitleState } from '$lib/types';

	interface Props {
		title: Title;
		state?: TitleState;
		onclick?: () => void;
	}

	let { title, state = 'unrated', onclick }: Props = $props();

	const stateClasses: Record<TitleState, string> = {
		shelved: 'bg-surface opacity-100',
		rejected_seen: 'bg-surface/50 opacity-70',
		rejected_unseen: 'bg-surface/50 border-dashed border-border opacity-70',
		watchlist: 'bg-surface/80 opacity-90',
		unrated: 'bg-surface opacity-100'
	};

	const indicatorClasses: Record<TitleState, string> = {
		shelved: 'bg-accent',
		rejected_seen: 'bg-muted/30',
		rejected_unseen: 'bg-muted/30',
		watchlist: 'bg-muted/50',
		unrated: 'bg-border'
	};
</script>

{#snippet tileContent()}
	<div class="spine-mark {indicatorClasses[state]}" data-state={state}></div>
	<div class="text-left">
		<p
			class="text-base font-medium leading-tight {state === 'rejected_unseen' || state === 'watchlist'
				? 'text-muted'
				: 'text-text'}"
		>
			{title.name}
		</p>
		<p class="text-sm text-muted">{title.year ?? 'N/A'}</p>
	</div>
{/snippet}

{#if onclick}
	<button
		{onclick}
		class="flex w-full items-center space-x-3 rounded-xl border border-transparent p-3 transition-colors hover:border-border/50 {stateClasses[state]}"
	>
		{@render tileContent()}
	</button>
{:else}
	<div
		class="flex items-center space-x-3 rounded-xl border border-transparent p-3 transition-colors {stateClasses[state]}"
	>
		{@render tileContent()}
	</div>
{/if}
