<script lang="ts">
	interface Props {
		onDismiss?: () => void;
	}

	let { onDismiss }: Props = $props();
</script>

<div class="rounded-xl border border-border bg-surface/50 p-4">
	<p class="text-sm text-muted">
		Looks like you stopped mid-session last time. No worries—your choices still count. You can
		start a new session anytime.
	</p>
	{#if onDismiss}
		<button
			onclick={onDismiss}
			class="mt-2 text-xs font-medium text-faint hover:text-muted"
		>
			Dismiss
		</button>
	{/if}
</div>
