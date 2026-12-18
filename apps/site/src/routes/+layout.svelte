<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';
	import HomeNav from '$lib/HomeNav.svelte';
	import HomeFooter from '$lib/HomeFooter.svelte';
	import SiteNav from '$lib/SiteNav.svelte';
	import SiteFooter from '$lib/SiteFooter.svelte';

	let { children } = $props();

	const canonicalUrl = $derived.by(() => {
		const path = page.url.pathname === '/' ? '' : page.url.pathname.replace(/\/$/, '');
		return `https://solus.sh${path}`;
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link rel="canonical" href={canonicalUrl} />
	<meta property="og:url" content={canonicalUrl} />
	<meta name="twitter:url" content={canonicalUrl} />
</svelte:head>

{#if page.url.pathname === '/'}
	<div class="homepage">
		<HomeNav />
		{@render children()}
		<HomeFooter />
	</div>
{:else}
	<SiteNav />
	{@render children()}
	<SiteFooter />
{/if}
