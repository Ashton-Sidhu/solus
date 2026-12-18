<script lang="ts">
	import { afterNavigate } from "$app/navigation";
	import DownloadButton from "./DownloadButton.svelte";
	import HomeBrand from "./HomeBrand.svelte";

	const links = [
		{ label: "Product", href: "#workspace" },
		{ label: "Enterprise", href: "#data" },
		{ label: "Security", href: "#security" },
		{ label: "Resources", href: "#resources" },
	];

	let menuOpen = $state(false);
	let menuButton: HTMLButtonElement;
	afterNavigate(() => (menuOpen = false));

	function handleKey(event: KeyboardEvent) {
		if (menuOpen && event.key === "Escape") {
			menuOpen = false;
			menuButton.focus();
		}
	}
</script>

<svelte:window onkeydown={handleKey} />

<header class="relative z-10 text-[15px] tracking-[-0.016em]">
	<div class="home-width flex h-16 items-center justify-between md:h-[74px]">
		<div class="mr-auto lg:w-[210px]"><HomeBrand /></div>
		<nav aria-label="Primary" class="hidden items-center gap-5 md:flex lg:gap-8">
			{#each links as link (link.href)}
				<a class="hover:underline hover:underline-offset-4" href={link.href}>{link.label}</a>
			{/each}
		</nav>
		<div class="ml-auto flex items-center justify-end gap-3 md:gap-5 lg:w-[210px]">
			<a class="hidden hover:underline hover:underline-offset-4 md:inline" href="https://app.solus.sh/sign-in">Sign in</a>
			<DownloadButton size="sm" compact />
			<button
				bind:this={menuButton}
				type="button"
				class="grid size-10 cursor-pointer place-items-center md:hidden"
				aria-expanded={menuOpen}
				aria-label={menuOpen ? "Close menu" : "Open menu"}
				onclick={() => (menuOpen = !menuOpen)}
			>
				<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
					<path d={menuOpen ? "M5 5l14 14M5 19 19 5" : "M2 8h20M2 16h20"} />
				</svg>
			</button>
		</div>
	</div>
	{#if menuOpen}
		<nav aria-label="Mobile" class="absolute inset-x-0 border-y border-line bg-bg p-4 shadow-lg md:hidden">
			{#each [...links, { label: "Sign in", href: "https://app.solus.sh/sign-in" }] as link (link.href)}
				<a class="block rounded-lg p-3 hover:bg-black/5" href={link.href} onclick={() => (menuOpen = false)}>{link.label}</a>
			{/each}
		</nav>
	{/if}
</header>
