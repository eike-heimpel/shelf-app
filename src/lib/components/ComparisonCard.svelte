<script lang="ts">
	import type { Title, ShelfId } from '$lib/types';
	import { getShelfName } from '$lib/shelves';
	import { lightImpact } from '$lib/haptics';

	interface Props {
		titleA: Title;
		titleB: Title;
		shelfId?: ShelfId;
		onResult: (winnerId: string) => void;
		isCommitting?: boolean;
		winnerId?: string | null;
	}

	let { titleA, titleB, shelfId, onResult, isCommitting = false, winnerId = null }: Props = $props();

	let isGreatest = $derived(shelfId === 'greatest');

	let questionText = $derived(
		isGreatest
			? 'Which is the greater film?'
			: 'If you could only keep one, which would you keep?'
	);
</script>

<div class="flex h-full flex-col items-center p-4 text-center">
	<!-- Above midline: header + Option A -->
	<div class="flex-1 flex flex-col justify-end w-full max-w-xs">
		<header class="space-y-2 mb-6">
			{#if shelfId}
				<div class="mb-1">
					<span class="inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-medium text-muted/70 bg-surface/60 border border-border/30">{getShelfName(shelfId)}</span>
				</div>
			{/if}
			<h2 class="text-[10px] font-bold uppercase tracking-[0.2em] text-muted">Refining this shelf</h2>
			<p class="text-sm font-medium text-muted">{questionText}</p>
		</header>
		<button
			onclick={() => { lightImpact(); onResult(titleA.id); }}
			disabled={isCommitting}
			class="relative flex w-full flex-col justify-center rounded-2xl bg-surface px-5 py-4 text-left shadow-sm transition-all duration-150 active:scale-[0.98] active:bg-surface2 hover:shadow-md border min-h-[7rem]
				{winnerId === titleA.id ? 'scale-[1.02] border-accent ring-1 ring-accent' : 'border-transparent hover:border-border/50'}
				{isCommitting && winnerId !== titleA.id ? 'opacity-60 translate-y-1' : ''}"
		>
			<span class="text-lg font-bold text-text leading-snug">{titleA.name}</span>
			<span class="text-sm font-medium text-muted mt-1">{titleA.year ?? '\u00A0'}</span>
		</button>
	</div>

	<!-- Midline divider (stable anchor) -->
	<div class="h-6 shrink-0 flex items-center justify-center w-full max-w-xs">
		<div class="h-px w-8 bg-border/50"></div>
	</div>

	<!-- Below midline: Option B -->
	<div class="flex-1 flex flex-col w-full max-w-xs">
		<button
			onclick={() => { lightImpact(); onResult(titleB.id); }}
			disabled={isCommitting}
			class="relative flex w-full flex-col justify-center rounded-2xl bg-surface px-5 py-4 text-left shadow-sm transition-all duration-150 active:scale-[0.98] active:bg-surface2 hover:shadow-md border min-h-[7rem]
				{winnerId === titleB.id ? 'scale-[1.02] border-accent ring-1 ring-accent' : 'border-transparent hover:border-border/50'}
				{isCommitting && winnerId !== titleB.id ? 'opacity-60 translate-y-1' : ''}"
		>
			<span class="text-lg font-bold text-text leading-snug">{titleB.name}</span>
			<span class="text-sm font-medium text-muted mt-1">{titleB.year ?? '\u00A0'}</span>
		</button>
	</div>
</div>
