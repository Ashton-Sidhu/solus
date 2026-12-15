<script lang="ts">
	import DownloadButton from "$lib/DownloadButton.svelte";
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

	const faqs = [
		{
			q: "Can we fully self-host Solus?",
			a: "Yes. You can run the Solus server, agents and Solus Cloud control plane on your own infrastructure, on premises or in your private cloud. You choose which model providers your agents use.",
		},
		{
			q: "What data leaves our network?",
			a: "Your repositories stay on the host you choose. Agents send prompts and relevant context, which can include code, to the model provider. You control which tools agents can use and whether Solus saves a copy of each session to Solus Cloud.",
		},
		{
			q: "Do we need a Solus Cloud account?",
			a: "No. You can run Solus locally without an account. Sign in to use shared projects, manage hosts and set policies for your organization.",
		},
		{
			q: "Can we use our existing Claude Code and Codex accounts?",
			a: "Yes. Solus uses the sign-ins for Claude Code and Codex on the host. You don’t need a separate API key for Solus.",
		},
		{
			q: "Where do we store credentials?",
			a: "Store credentials in the host vault or your Solus account. You can give agents access to specific tools without putting secrets in a prompt.",
		},
		{
			q: "Which platforms does Solus support?",
			a: "Use Solus on macOS 12 or later with Apple silicon, Windows, Linux, iPhone, Android or the web. You can also run a standalone server on Linux or an Apple silicon Mac.",
		},
		{
			q: "How can we tell if a pilot is working?",
			a: "Choose a task your team repeats, such as reviewing a release. Compare review time, rework and cost with and without agents. Use Insights to check which tools the agents used and how much each run cost.",
		},
		{
			q: "What does Solus cost?",
			a: "Solus is free during the beta. Your model provider’s fees still apply. The source is available under the Business Source License and will switch to Apache 2.0 in 2030.",
		},
	];
</script>

<svelte:head>
	<meta name="theme-color" content="#fdf7f2" />
	<link rel="preload" href="/home/glass.webp" as="image" />
</svelte:head>

{#snippet arrow(down = false)}
	<svg class={down ? "rotate-90" : ""} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M3 12h18m-8-8 8 8-8 8" />
	</svg>
{/snippet}

<main>
	<section>
		<div class="home-width flex flex-col items-center gap-[18px] pt-[38px] pb-4 text-center sm:gap-5 sm:pt-16 sm:pb-[42px]">
			<h1 class="text-[clamp(34px,11.2vw,54px)] leading-[1.045] font-medium tracking-[-0.055em] text-balance sm:text-[clamp(46px,5.14vw,74px)] sm:leading-[1.027] sm:tracking-[-0.062em]">
				One workspace for your AI agents.
			</h1>
			<p class="max-w-[340px] text-[17px] leading-[25px] tracking-[-0.021em] text-ink-2 sm:max-w-[74%] sm:text-[clamp(17px,1.5vw,20px)] sm:leading-[1.45]">
				Run Claude Code and Codex in parallel with secure access to your tools and data.<br class="hidden lg:block" />
				Track usage and cost as more teams adopt AI.
			</p>
			<div class="flex items-center gap-2.5 sm:pt-1.5">
				<DownloadButton compact />
				<a href="#workspace" class="btn btn-secondary max-sm:hidden">Explore the workspace {@render arrow(true)}</a>
			</div>
			<details class="group max-w-full text-sm text-ink-2">
				<summary class="inline-flex cursor-pointer list-none items-center gap-1 hover:text-ink [&::-webkit-details-marker]:hidden">
					Other install options
					<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" class="group-open:rotate-180" aria-hidden="true">
						<path d="m4 6 4 4 4-4" />
					</svg>
				</summary>
				<div id="downloads" class="mt-3 rounded-2xl border border-line bg-bg p-5">
					<DownloadButton showOthers showBrew showServer />
				</div>
			</details>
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

	<section id="faq" aria-labelledby="faq-title" class="home-width grid items-start gap-9 py-16 md:grid-cols-[40%_53.35%] md:justify-between md:gap-0 lg:py-28">
		<div class="home-copy md:pt-5">
			<h2 id="faq-title" class="max-w-[450px] text-[clamp(34px,3.75vw,54px)]!">Frequently asked questions</h2>
			<a href="/docs" class="home-link">Read the docs {@render arrow()}</a>
		</div>
		<div class="divide-y divide-line border-y border-line">
			{#each faqs as faq, index (faq.q)}
				<details open={index === 0} class="group">
					<summary class="flex cursor-pointer list-none items-center justify-between gap-5 py-5 text-[clamp(18px,1.5vw,21px)] leading-snug font-medium tracking-[-0.03em] lg:py-6 [&::-webkit-details-marker]:hidden">
						{faq.q}
						<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" class="shrink-0" aria-hidden="true">
							<path d="M3 10h14" />
							<path d="M10 3v14" class="group-open:hidden" />
						</svg>
					</summary>
					<p class="-mt-2 pb-6 text-[clamp(16px,1.4vw,18px)] leading-relaxed tracking-[-0.016em] text-ink-2 md:pr-10">{faq.a}</p>
				</details>
			{/each}
		</div>
	</section>
</main>
