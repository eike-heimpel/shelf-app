<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';

	let { children } = $props();

	// Enable debug logging by default
	$effect(() => {
		if (typeof localStorage !== 'undefined' && !localStorage.debug) {
			localStorage.debug = 'shelf:composer,shelf:selector:discovery';
		}
	});

	// Register service worker for PWA (disabled on native Capacitor builds)
	$effect(() => {
		if (typeof window === 'undefined') return;

		const isNative =
			'Capacitor' in window && (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
		if (isNative) return;

		if ('serviceWorker' in navigator) {
			window.addEventListener('load', () => {
				navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
			});
		}
	});
</script>

<svelte:head>
	<title>Shelf</title>
	<link rel="icon" href={favicon} />
</svelte:head>
{@render children()}
