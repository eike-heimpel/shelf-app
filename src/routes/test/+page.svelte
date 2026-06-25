<script>
	const colors = [
		{ name: 'bg', cal: 'bg-bg', hex: 'var(--bg)' },
		{ name: 'surface', cal: 'bg-surface', hex: 'var(--surface)' },
		{ name: 'surface-2', cal: 'bg-surface2', hex: 'var(--surface-2)' },
		{ name: 'text', cal: 'bg-text', hex: 'var(--text)' },
		{ name: 'muted', cal: 'bg-muted', hex: 'var(--muted)' },
		{ name: 'faint', cal: 'bg-faint', hex: 'var(--faint)' },
		{ name: 'border', cal: 'bg-border', hex: 'var(--border)' },
		{ name: 'accent', cal: 'bg-accent', hex: 'var(--accent)' },
		{ name: 'accent-2', cal: 'bg-accent2', hex: 'var(--accent-2)' },
		{ name: 'danger', cal: 'bg-danger', hex: 'var(--danger)' }
	];
</script>

<div class="min-h-screen bg-bg text-text p-8 font-sans">
	<div class="max-w-md mx-auto space-y-12">
		
		<header>
			<h1 class="text-3xl font-medium">Design System</h1>
			<p class="text-muted mt-2">v1 Prototype Showcase</p>
		</header>

		<!-- Typography Scale -->
		<section class="space-y-4">
			<h2 class="text-sm font-bold uppercase tracking-wider text-muted border-b border-border pb-2">Typography</h2>
			
			<div class="space-y-2">
				<p class="text-xl font-medium">Title (text-xl / font-medium)</p>
				<p class="text-base font-medium">Item Title (text-base / font-medium)</p>
				<p class="text-sm tracking-wide text-muted">SECTION HEADING (text-sm / tracking-wide / text-muted)</p>
				<p class="text-sm text-muted">Meta info (text-sm / text-muted)</p>
				<p class="text-base text-text">Body text (default)</p>
			</div>
		</section>

		<!-- Colors -->
		<section class="space-y-4">
			<h2 class="text-sm font-bold uppercase tracking-wider text-muted border-b border-border pb-2">Colors</h2>
			
			<div class="grid grid-cols-2 gap-4">
				{#each colors as color}
					<div class="flex items-center space-x-3 p-2 rounded-lg border border-border bg-white/50">
						<div class="{color.cal} w-10 h-10 rounded shadow-sm border border-black/5"></div>
						<div class="text-xs">
							<p class="font-medium text-text">{color.name}</p>
							<p class="text-muted font-mono">{color.hex}</p>
						</div>
					</div>
				{/each}
			</div>
		</section>

		<!-- Buttons / UI Elements -->
		<section class="space-y-4">
			<h2 class="text-sm font-bold uppercase tracking-wider text-muted border-b border-border pb-2">UI Elements</h2>

			<div class="space-y-4">
				<div>
					<button class="w-full bg-accent text-white py-3 px-6 rounded-2xl font-medium shadow-soft">
						Primary CTA
					</button>
				</div>
				
				<div>
					<button class="w-full bg-surface text-text py-3 px-6 rounded-2xl font-medium border border-border">
						Secondary Action
					</button>
				</div>
			</div>
		</section>

		<!-- Card Examples -->
		<section class="space-y-4">
			<h2 class="text-sm font-bold uppercase tracking-wider text-muted border-b border-border pb-2">Cards / Tiles</h2>

			<!-- Comparison Card -->
			<div class="bg-surface p-4 rounded-xl shadow-soft space-y-3">
				<div class="bg-white p-4 rounded-lg flex items-center justify-between border border-border/50">
					<div>
						<p class="text-base font-medium">Inception</p>
						<p class="text-sm text-muted">2010</p>
					</div>
					<div class="w-6 h-6 rounded-full border border-border flex items-center justify-center text-xs text-muted">
						A
					</div>
				</div>
				<div class="bg-white p-4 rounded-lg flex items-center justify-between border border-border/50">
					<div>
						<p class="text-base font-medium">Interstellar</p>
						<p class="text-sm text-muted">2014</p>
					</div>
					<div class="w-6 h-6 rounded-full border border-border flex items-center justify-center text-xs text-muted">
						B
					</div>
				</div>
			</div>

			<!-- Title Tile (Seen) -->
			<div class="p-3 bg-surface rounded-xl flex items-center space-x-3">
				<div class="w-1 h-8 rounded-full bg-accent"></div>
				<div>
					<p class="text-base font-medium">The Matrix</p>
					<p class="text-sm text-muted">1999</p>
				</div>
			</div>

			<!-- Title Tile (Unseen) -->
			<div class="p-3 bg-surface/50 border border-border border-dashed rounded-xl flex items-center space-x-3 opacity-70">
				<div class="w-1 h-8 rounded-full bg-muted/30"></div>
				<div>
					<p class="text-base font-medium text-muted">Dune: Part Two</p>
					<p class="text-sm text-muted">2024</p>
				</div>
			</div>

		</section>

	</div>
</div>
