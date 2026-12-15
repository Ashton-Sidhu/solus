<script lang="ts">
	import BrandMark from "./BrandMark.svelte";

	const labels = ["Claude Code", "Codex", "GitHub", "Linear", "Slack", "Jira"];
</script>

<div id="uses" class="home-width flex flex-col gap-6 pt-6 pb-14 lg:flex-row lg:items-center lg:justify-between lg:pt-[54px] lg:pb-[84px]">
	<p class="leading-snug tracking-[-0.017em] text-ink-2 lg:max-w-[130px]">Works with your existing tools</p>
	<ul class="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:flex lg:w-[79%] lg:justify-between">
		{#each labels as label (label)}
			<li class="flex items-center gap-2 text-[clamp(16px,1.5vw,22px)] font-semibold tracking-[-0.04em]">
				<span class="shrink-0 brightness-0 opacity-85"><BrandMark {label} size={28} /></span>
				{label}
			</li>
		{/each}
	</ul>
</div>
