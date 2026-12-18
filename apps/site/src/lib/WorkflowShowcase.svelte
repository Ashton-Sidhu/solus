<script lang="ts">
	import Shot from "./Shot.svelte";

	const examples = [
		{
			slug: "agents",
			label: "Agents",
			caption: "Review the results alongside the agents’ recommendation.",
			alt: "Four agents recommend a staged checkout rollout. In the sample experiment, conversion rose from 63.2% to 71.4%, with 984 more orders.",
		},
		{
			slug: "access",
			label: "Secure access",
			caption: "Choose which tools agents can use and keep credentials out of the conversation.",
			alt: "The Commerce project allows GitHub, Zendesk and Stripe. The team stores a restricted Stripe test key in the host vault.",
		},
		{
			slug: "adoption",
			label: "Adoption",
			caption: "Compare agent usage and estimated costs across projects.",
			alt: "Sample usage over 30 days in Solus Insights. Claude ran 612 turns, Codex ran 394 and Gemini ran 242. The estimated API cost was $316 across 1,248 turns.",
		},
	] as const;

	let active = $state(0);
	const example = $derived(examples[active]);
</script>

<figure id="workspace" class="mx-auto w-[94%] max-w-[440px] scroll-mt-6 pb-8 sm:max-w-[1680px]">
	<div role="group" aria-label="Workspace examples" class="relative mb-2.5 flex w-fit items-center gap-1 text-sm tracking-[-0.02em]">
		{#each examples as item, index (item.slug)}
			<button
				type="button"
				aria-pressed={active === index}
				class="group min-h-11 cursor-pointer rounded-full font-medium whitespace-nowrap text-[#514f4a] hover:text-ink aria-pressed:text-[#1b2b47]"
				onclick={() => (active = index)}
			>
				<span class="block rounded-full px-2.5 py-2 group-hover:bg-white/60 group-aria-pressed:bg-linear-to-br group-aria-pressed:from-[#ceddf6] group-aria-pressed:to-[#e4ebf6] group-aria-pressed:inset-ring group-aria-pressed:inset-ring-[#4c60731c] min-[370px]:px-4">{item.label}</span>
			</button>
		{/each}
	</div>
	<div class="overflow-hidden rounded-[15px] bg-[#262523] shadow-[0_18px_48px_#08163429,0_3px_8px_#03041618] ring-1 ring-black/10">
		<Shot slug={example.slug} alt={example.alt} priority />
	</div>
	<figcaption aria-live="polite" class="mx-auto mt-6 max-w-[94%] text-center text-[15px] leading-snug tracking-[-0.016em] text-balance text-ink-2">{example.caption}</figcaption>
</figure>

<style>
	[role="group"]::before {
		content: "";
		position: absolute;
		inset: -100% -40%;
		z-index: -1;
		background: radial-gradient(ellipse closest-side, #fcf9f6ef 24%, #fcf9f6ce 54%, transparent);
		pointer-events: none;
	}
</style>
