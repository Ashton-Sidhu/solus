<script lang="ts">
	import { onMount, type Snippet } from "svelte";
	import { BREW_COMMAND, DOWNLOADS, SERVER_COMMANDS, SERVER_TARGETS, detectPlatform, type DownloadPlatform } from "./download";

	let {
		size = "md",
		compact = false,
		showOthers = false,
		showBrew = false,
		showServer = false,
		class: className = "",
		secondary,
	}: {
		size?: "sm" | "md" | "lg";
		compact?: boolean;
		showOthers?: boolean;
		showServer?: boolean;
		showBrew?: boolean;
		class?: string;
		secondary?: Snippet;
	} = $props();

	let platform = $state<DownloadPlatform>("mac");
	let showOptions = $state(false);
	let copied = $state<"server" | "brew" | null>(null);

	onMount(() => {
		platform = detectPlatform();
		showOptions = /android|iphone|ipad|ipod/i.test(navigator.userAgent)
			|| (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
	});

	function copy(text: string, which: "server" | "brew") {
		navigator.clipboard.writeText(text);
		copied = which;
		setTimeout(() => (copied = null), 2000);
	}

	const sizeClass = $derived(size === "sm" ? "btn-sm" : size === "lg" ? "h-12 px-6 text-[16px]" : "");
	const others = $derived(Object.values(DOWNLOADS).filter((other) => other !== DOWNLOADS[platform]));
</script>

{#snippet copyIcon()}
	<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
{/snippet}

{#snippet checkIcon()}
	<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
{/snippet}

<div class="flex flex-col gap-3 {compact ? 'w-fit' : 'max-sm:w-full'} {className}">
	<div class="flex flex-wrap items-center gap-3 max-sm:w-full max-sm:flex-col">
		<a
			href={compact && showOptions ? "/#downloads" : DOWNLOADS[platform].path}
			download={compact && showOptions ? undefined : DOWNLOADS[platform].filename}
			class="btn btn-dark {sizeClass} max-sm:w-full"
		>
			{compact ? "Download" : `Download for ${DOWNLOADS[platform].name}`}
			{#if !compact || size !== "sm"}
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M6 10l6 6 6-6M5 20h14" /></svg>
			{/if}
		</a>
		{#if showBrew && platform === "mac"}
			<button type="button" onclick={() => copy(BREW_COMMAND, "brew")} class="btn bg-raised text-ink hover:bg-brand-light {sizeClass} max-sm:w-full" aria-label="Copy the Homebrew install command">
				{#if copied === "brew"}{@render checkIcon()}Copied{:else}Copy Homebrew command{/if}
			</button>
		{/if}
		{#if secondary}{@render secondary()}{/if}
	</div>

	{#if showOthers}
		<span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-3">
			Also for
			{#each others as other (other.path)}
				<a href={other.path} download={other.filename} class="font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
					{other.name}
				</a>
			{/each}
			{#if showServer}
				<button
					type="button"
					onclick={() => copy(SERVER_COMMANDS[platform].command, "server")}
					class="ml-1 inline-flex cursor-pointer items-center gap-2 rounded-full bg-surface py-1 pr-2.5 pl-3 font-mono text-[12.5px] text-ink-2 transition-colors hover:bg-[#e6e4dd] hover:text-ink"
					title="{SERVER_TARGETS[platform]}: {SERVER_COMMANDS[platform].command}"
					aria-label="Copy the server install command"
				>
					<span class="font-sans font-medium">Server</span>
					<span class="text-ink-3">{SERVER_COMMANDS[platform].prompt}</span>{SERVER_COMMANDS[platform].label}
					{#if copied === "server"}{@render checkIcon()}{:else}{@render copyIcon()}{/if}
				</button>
			{/if}
		</span>

	{/if}
</div>
