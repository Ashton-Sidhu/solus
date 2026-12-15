<script lang="ts">
	import WorkflowShowcase from "$lib/WorkflowShowcase.svelte";
	import Shot from "$lib/Shot.svelte";
	import ToolMarks from "$lib/ToolMarks.svelte";

	const connections = [
		{
			slug: "connections",
			title: "Connect your data.",
			body: "Connect cloud apps and internal systems through MCP. Bring checkout events, payments and support tickets into one analysis.",
			alt: "The Commerce project connects to checkout events in PostHog, payments in Stripe and support tickets in Zendesk.",
		},
		{
			slug: "permissions",
			title: "Control tool access.",
			body: "Limit a connection to one folder. Let agents look up refunds in Stripe without giving them permission to issue one.",
			alt: "Stripe allows two read tools, List payments and List refunds. Create a refund is off.",
		},
	] as const;

	const policies = [
		{
			title: "Choose where agents run",
			body: "Run agents on your own machines, in your cloud or on a Solus host. Decide whether Solus can copy session history to the cloud.",
			icon: "M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1M6 17.5h1",
		},
		{
			title: "Govern data usage and access",
			body: "Choose which providers and models can process company data. Set the maximum permission level for agent sessions.",
			icon: "M4 10h16v11H4zM7 10V7a5 5 0 0 1 10 0v3M12 14v3",
		},
		{
			title: "Control who sees agent activity",
			body: "Choose whether members see only their own activity in Insights or can also review their team’s work.",
			icon: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7.5 12.5l3 3 6-7",
		},
	];
</script>

<svelte:head>
	<link rel="preload" href="/home/glass.webp" as="image" />
</svelte:head>

{#snippet arrow(down = false)}
	<svg class={down ? "rotate-90" : ""} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M3 12h18m-8-8 8 8-8 8" />
	</svg>
{/snippet}

{#snippet pilot()}
	<a href="https://app.solus.sh/sign-in" class="btn btn-dark">Plan a pilot {@render arrow()}</a>
{/snippet}

<main>
	<section class="hero relative isolate">
		<div class="home-width flex flex-col items-center gap-[18px] pt-[38px] pb-[52px] text-center sm:gap-5 sm:pt-16 sm:pb-[82px]">
			<h1 class="text-[clamp(34px,11.2vw,54px)] leading-[1.045] font-medium tracking-[-0.055em] text-balance sm:text-[clamp(46px,5.14vw,74px)] sm:leading-[1.027] sm:tracking-[-0.062em]">
				One workspace for your AI agents.
			</h1>
			<p class="max-w-[340px] text-[17px] leading-[25px] tracking-[-0.021em] text-ink-2 sm:max-w-[74%] sm:text-[clamp(17px,1.5vw,20px)] sm:leading-[1.45]">
				Run Claude Code and Codex in parallel with secure access to your tools and data.<br class="hidden lg:block" />
				Track usage and cost as more teams adopt AI.
			</p>
			<div class="flex items-center gap-2.5 sm:pt-1.5">
				{@render pilot()}
				<a href="#workspace" class="btn btn-secondary max-sm:hidden">Explore the workspace {@render arrow(true)}</a>
			</div>
		</div>
		<WorkflowShowcase />
	</section>

	<ToolMarks />

	<section id="data" aria-label="Data and tool access" class="home-section">
		<div class="home-width grid gap-12 md:grid-cols-2 lg:gap-[6.1%]">
			{#each connections as connection (connection.slug)}
				<article class="home-copy">
					<h2>{connection.title}</h2>
					<p>{connection.body}</p>
					<div class="mt-auto w-full pt-3">
						<div class="overflow-hidden rounded-xl shadow-[0_4px_20px_#3028100a]">
							<Shot slug={connection.slug} alt={connection.alt} />
						</div>
					</div>
				</article>
			{/each}
		</div>
	</section>

	<section id="security" class="home-section lg:pt-[76px] lg:pb-24">
		<div id="cloud" class="home-width grid items-start gap-9 md:grid-cols-[40%_53.35%] md:justify-between md:gap-0">
			<div class="home-copy md:pt-6">
				<h2 class="max-w-[500px] text-[clamp(34px,3.75vw,54px)]!">Set policies for your organization.</h2>
				<a href="/docs#network-security" class="home-link">Explore security {@render arrow()}</a>
			</div>
			<ul class="divide-y divide-line border-y border-line">
				{#each policies as policy (policy.title)}
					<li class="flex gap-5 py-6 lg:gap-6 lg:py-[30px]">
						<svg width="28" height="28" viewBox="-1 -1 26 26" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true">
							<path d={policy.icon} />
						</svg>
						<div class="home-copy gap-2">
							<h3 class="text-[clamp(19px,1.7vw,23px)] leading-[1.3] font-medium tracking-[-0.033em]">{policy.title}</h3>
							<p>{policy.body}</p>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	</section>

	<section id="observability" class="home-section">
		<div class="home-width grid items-center gap-8 md:grid-cols-[34%_59.45%] md:justify-between md:gap-0">
			<div class="home-copy">
				<span class="flex items-center gap-2 text-[15px] tracking-[-0.016em]">
					<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
						<path d="M1 12h5L9 3l6 18 3-9h5" />
					</svg>
					Observability
				</span>
				<h2>Trace the work behind each answer.</h2>
				<p>Insights shows which tools ran, how long each step took and the estimated cost of the run.</p>
				<p>Export traces and metrics through OpenTelemetry to monitor agents alongside your other services.</p>
			</div>
			<Shot slug="trace" alt="A sample checkout analysis took 1 minute 24 seconds and cost an estimated $0.42. The timeline shows three tool calls, verification and reporting." />
		</div>
	</section>

	<section id="workflow" class="home-width grid items-center gap-8 rounded-[14px] bg-linear-[117deg,#dce8f7_0%,#e8eff8_42%,#edf1f6_100%] px-6 py-8 md:grid-cols-[64%_32%] md:justify-between md:gap-0 lg:px-10 lg:py-12">
		<div class="home-copy md:col-start-2">
			<h2>Give the next team a head start.</h2>
			<p>Once a pilot works, save the instructions as a skill other teams can use. Schedule recurring tasks like dependency checks and release notes. Open any run to see what happened.</p>
			<a href="/docs#automations" class="home-link">Explore automations {@render arrow()}</a>
		</div>
		<div class="overflow-hidden rounded-[9px] shadow-[0_5px_20px_#30281012] md:col-start-1 md:row-start-1">
			<Shot slug="automations" alt="Five scheduled automations, including invoice checks, dependency audits and weekly release notes, with their recent runs." />
		</div>
	</section>

	<section class="home-width flex flex-col items-center gap-[22px] py-18 text-center lg:pt-28 lg:pb-[120px]">
		<h2 class="text-[clamp(34px,3.65vw,52px)] leading-[1.12] font-medium tracking-[-0.052em] text-balance">What would make your pilot a success?</h2>
		<p class="max-w-[520px] text-[17px] leading-normal tracking-[-0.02em] text-balance text-ink-2 sm:text-xl">
			Choose one task. Compare review time, rework, and cost before you roll it out to more teams.
		</p>
		{@render pilot()}
	</section>
</main>

<style>
	.hero::before {
		content: "";
		position: absolute;
		z-index: -1;
		inset-inline: 0;
		top: -74px;
		height: clamp(600px, 47.4vw, 780px);
		background: linear-gradient(transparent 72%, var(--color-bg)), url('/home/glass.webp') center bottom / 100% 106% no-repeat;
		pointer-events: none;
	}

	@media (640px <= width < 1024px) {
		.hero::before {
			background-size: 100% 100%, 100% 87%;
			background-color: #fcf8f5;
		}
	}

	@media (width < 640px) {
		.hero::before {
			top: -64px;
			height: 620px;
			background: linear-gradient(#fcf8f5 28%, transparent 55%, transparent 76%, var(--color-bg)), url('/home/glass.webp') center bottom / 100% 74% no-repeat;
		}
	}
</style>
