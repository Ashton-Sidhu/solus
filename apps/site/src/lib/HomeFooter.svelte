<script lang="ts">
	import HomeBrand from "./HomeBrand.svelte";
</script>

<footer id="resources" class="border-t border-line">
	<div class="home-width flex flex-col gap-6 py-8 text-[15px] tracking-[-0.016em] lg:flex-row lg:items-center lg:justify-between">
		<HomeBrand />
		<nav aria-label="Resources" class="flex flex-wrap gap-x-4 gap-y-4 text-sm sm:text-[15px] lg:gap-8 [&_a:hover]:underline">
			<a href="#faq">FAQ</a>
			<a href="/docs"><span class="sm:hidden">Docs</span><span class="max-sm:hidden">Documentation</span></a>
			<a href="/docs#network-security">Security</a>
			<a href="https://github.com/Ashton-Sidhu/solus">GitHub</a>
			<a href="/privacy">Privacy</a>
			<a href="/terms">Terms</a>
		</nav>
	</div>
</footer>
