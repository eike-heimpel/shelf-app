<script lang="ts">
	import { fly, fade } from 'svelte/transition';

	interface Props {
		shelf: 'favorites' | 'greatest';
		onDismiss: () => void;
	}

	let { shelf, onDismiss }: Props = $props();

	const content = $derived(
		shelf === 'favorites'
			? {
					eyebrow: 'FAVORITES',
					title: 'How to think about Favorites',
					body: "When you compare two movies, try choosing the one you’d keep.",
					question: 'If you could only keep one, which would you keep?'
				}
			: {
					eyebrow: 'GREATEST',
					title: 'How to think about Greatest',
					body: 'When you compare two films, consider craft, ambition, and lasting impact.',
					question: 'Which is the greater film?'
				}
	);
</script>

<!-- Light backdrop -->
<div
	class="fixed inset-0 z-40 sheet-backdrop"
	role="presentation"
	transition:fade={{ duration: 150 }}
	onclick={onDismiss}
	onkeydown={(e) => e.key === 'Escape' && onDismiss()}
></div>

<!-- Bottom sheet card -->
<div
	class="fixed inset-x-0 bottom-0 z-50 flex justify-center p-4 pb-8"
	style="padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 2rem);"
	role="dialog"
	aria-modal="true"
	aria-labelledby="framing-title"
	transition:fly={{ y: 100, duration: 200 }}
>
	<div class="w-full max-w-sm rounded-2xl border border-border/50 bg-surface p-6 shadow-soft">
		<!-- Eyebrow -->
		<p class="mb-2 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
			{content.eyebrow}
		</p>

		<!-- Title -->
		<h2 id="framing-title" class="mb-3 text-lg font-semibold text-text">
			{content.title}
		</h2>

		<!-- Body -->
		<p class="mb-2 text-sm text-muted">
			{content.body}
		</p>

		<!-- Emphasized question -->
		<p class="mb-6 text-sm font-medium text-text">
			{content.question}
		</p>

		<button
			onclick={onDismiss}
			class="w-full rounded-xl bg-accent px-4 py-3 font-medium text-white transition-all hover:opacity-90 active:scale-[0.98]"
		>
			Continue
		</button>
	</div>
</div>
