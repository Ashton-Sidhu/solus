<script lang="ts">
	import HomeBrand from "./HomeBrand.svelte";
	import DownloadButton from "./DownloadButton.svelte";

	const faqs = [
		{ q: "Do I need Solus Cloud?", a: "No. Solus runs on your own machine with no account. Signing in adds organizations, sharing, managed hosts, and sync." },
		{ q: "Do I need an API key?", a: "No. Solus drives the Claude Code and Codex tools you already have installed and signed in." },
		{ q: "Where do my credentials live?", a: "Store credentials in the host vault or your Solus account. Give agents access to specific tools without putting credentials in the prompt." },
		{ q: "Where does my code go?", a: "Your code stays on the host you choose. Your organization can set a policy for saving session history to Solus Cloud." },
		{ q: "What does it run on?", a: "Desktop apps for macOS 12 and later on Apple Silicon, Windows, and Linux; any browser; iPhone and Android; and a headless server for Linux or macOS." },
		{ q: "What does it cost?", a: "Free during the beta. The source is public under the Business Source License, which converts to Apache 2.0 in 2030." },
	];
</script>

<footer id="resources" class="border-t border-line">
	<div class="home-width flex flex-col gap-6 py-8 text-[15px] tracking-[-0.016em] lg:flex-row lg:items-center lg:justify-between">
		<HomeBrand />
		<nav aria-label="Resources" class="flex flex-wrap gap-x-4 gap-y-4 text-sm sm:text-[15px] lg:gap-8 [&_a:hover]:underline">
			<a href="/docs"><span class="sm:hidden">Docs</span><span class="max-sm:hidden">Documentation</span></a>
			<a href="/docs#network-security">Security</a>
			<a href="https://github.com/Ashton-Sidhu/solus">GitHub</a>
			<a href="/privacy">Privacy</a>
			<a href="/terms">Terms</a>
		</nav>
	</div>
	<div class="home-width grid items-start gap-5 pb-8 sm:grid-cols-2">
		<details class="border-t border-line pt-4">
			<summary class="cursor-pointer text-[15px]">Download Solus</summary>
			<div id="downloads">
				<DownloadButton showOthers showBrew showServer class="mt-5" />
			</div>
		</details>
		<details id="faq" class="border-t border-line pt-4">
			<summary class="cursor-pointer text-[15px]">Frequently asked questions</summary>
			<dl class="leading-relaxed">
				{#each faqs as faq (faq.q)}
					<dt class="mt-5 font-medium">{faq.q}</dt>
					<dd class="mt-1 text-ink-2">{faq.a}</dd>
				{/each}
			</dl>
		</details>
	</div>
</footer>
