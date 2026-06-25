<script lang="ts">
	interface Props {
		title: string;
		label?: string;
		children?: import('svelte').Snippet;
		onInfoClick?: () => void;
	}

	let { title, label, children, onInfoClick }: Props = $props();

    // Simple id derivation for v1 "Favorites" -> "favorites"
    let shelfId = $derived(title.toLowerCase());
</script>

<div class="space-y-4">
	<a
		href="/shelf/{shelfId}"
		class="group flex items-center justify-between rounded-lg px-2 py-2 -mx-2 transition-colors hover:bg-surface/50 active:bg-surface2"
	>
		<div class="flex items-center space-x-2">
			<h2 class="text-lg font-bold text-text">{title}</h2>
			{#if onInfoClick}
				<button
					onclick={(e) => {
						e.stopPropagation();
						e.preventDefault();
						onInfoClick();
					}}
					class="text-muted hover:text-text transition-colors"
					aria-label="About shelves"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						fill="none"
						viewBox="0 0 24 24"
						stroke-width="1.5"
						stroke="currentColor"
						class="w-5 h-5"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="m11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z"
						/>
					</svg>
				</button>
			{/if}
		</div>
		<div class="flex items-center space-x-2">
			{#if label}
				<span class="paper-pill paper-pill-label">
					{label}
				</span>
			{/if}
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 20 20"
				fill="currentColor"
				class="w-5 h-5 text-muted transition-transform group-hover:translate-x-0.5"
			>
				<path
					fill-rule="evenodd"
					d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
					clip-rule="evenodd"
				/>
			</svg>
		</div>
	</a>

	<div class="space-y-3">
		{@render children?.()}
    </div>
</div>
