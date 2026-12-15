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
			title: "Limit access by project.",
			description: "Give checkout agents access to payment and support tools. Keep other accounts out of reach.",
			caption: "Choose which tools agents can use in each project.",
			alt: "The Commerce project allows agents to use GitHub, Zendesk and Stripe. Slack and Google Drive are off.",
		},
		{
			slug: "adoption",
			label: "Adoption",
			title: "See what a pilot costs.",
			description: "Review how often teams use each agent and compare estimated costs over the last 30 days.",
			caption: "Compare usage and estimated API costs by project.",
			alt: "Solus Insights shows 1,248 turns in 30 days and an estimated API cost of $316, broken down by agent.",
		},
	] as const;

	let active = $state(0);
	const example = $derived(examples[active]);
</script>

<figure id="workspace" class="home-width scroll-mt-6">
	<div class="mx-auto grid aspect-[356/754] max-w-[440px] grid-cols-1 content-center sm:aspect-[1312/677] sm:max-w-none sm:px-[1.9%]">
		{#if example.slug !== "agents"}
			<div class="mx-auto mb-6 max-w-[90%] rounded-2xl bg-bg/95 p-4 sm:hidden">
				<h2 class="text-[24px] leading-tight font-medium tracking-[-0.035em]">{example.title}</h2>
				<p class="mt-2 text-base text-ink-2">{example.description}</p>
			</div>
		{/if}
		<div class="w-full justify-self-center overflow-hidden rounded-[15px] shadow-[0_18px_48px_#08163429,0_3px_8px_#03041618] ring-1 ring-black/10 transition-none sm:self-center {example.slug !== 'agents' ? 'sm:w-[87.5%]' : ''}">
			<Shot slug={example.slug} alt={example.alt} priority />
		</div>
	</div>
	<figcaption class="mt-5 flex flex-col gap-3 pb-9 text-[15px] leading-snug tracking-[-0.016em] md:flex-row md:items-center md:justify-between">
		<div role="group" aria-label="Workspace examples" class="flex items-center justify-between gap-1 sm:justify-start">
			{#each examples as item, index (item.slug)}
				<button
					type="button"
					aria-pressed={active === index}
					class="min-h-10 cursor-pointer rounded-full px-2 text-[14px] whitespace-nowrap text-ink-2 hover:bg-black/5 aria-pressed:bg-[#e6e6e0] aria-pressed:text-ink min-[370px]:px-4 sm:text-base"
					onclick={() => (active = index)}
				>
					{item.label}
				</button>
			{/each}
		</div>
		<p aria-live="polite" class="md:text-right">{example.caption}</p>
	</figcaption>
</figure>
