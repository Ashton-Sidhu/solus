<script lang="ts">
	const sizes = {
		agents: [3360, 1800, 712, 1508],
		access: [3360, 1800, 712, 1508],
		adoption: [3360, 1800, 712, 1508],
		connections: [1232, 560, 700, 458],
		permissions: [1232, 560, 700, 458],
		trace: [1560, 1014, 700, 834],
		automations: [1574, 808, 624, 624],
	};

	let { slug, alt, priority = false }: { slug: keyof typeof sizes; alt: string; priority?: boolean } = $props();
	const [width, height, mobileWidth, mobileHeight] = $derived(sizes[slug]);
</script>

<picture>
	<source media="(max-width: 639px)" srcset="/home/{slug}-mobile.webp" width={mobileWidth} height={mobileHeight} />
	<img
		src="/home/{slug}.webp"
		{alt}
		{width}
		{height}
		loading={priority ? "eager" : "lazy"}
		fetchpriority={priority ? "high" : "auto"}
		decoding="async"
		class="shot"
	/>
</picture>
