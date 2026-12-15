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
			alt: "Solus Insights shows 1,248 turns over 30 days at an estimated API cost of $316. Commerce accounted for 510 turns and $132.",
		},
	] as const;

	let active = $state(0);
	const example = $derived(examples[active]);
</script>

<figure id="workspace" class="mx-auto w-[94%] max-w-[440px] scroll-mt-6 pb-8 sm:max-w-[1680px]">
	<div role="group" aria-label="Workspace examples" class="mx-auto mb-4 flex w-fit items-center rounded-full bg-[#eae8e3]/95 p-1 text-[14px] tracking-[-0.02em] ring-1 ring-black/5 sm:mb-6 sm:text-base">
		{#each examples as item, index (item.slug)}
			<button
				type="button"
				aria-pressed={active === index}
				class="min-h-10 cursor-pointer rounded-full px-2.5 whitespace-nowrap text-ink-2 hover:text-ink aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-sm min-[370px]:px-4 sm:px-5"
				onclick={() => (active = index)}
			>
				{item.label}
			</button>
		{/each}
	</div>
	<div class="overflow-hidden rounded-[15px] bg-[#262523] shadow-[0_18px_48px_#08163429,0_3px_8px_#03041618] ring-1 ring-black/10">
		<Shot slug={example.slug} alt={example.alt} priority />
	</div>
	<figcaption aria-live="polite" class="mx-auto mt-6 max-w-[94%] text-center text-[15px] leading-snug tracking-[-0.016em] text-balance text-ink-2">{example.caption}</figcaption>
</figure>
