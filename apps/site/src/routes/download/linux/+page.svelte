<script lang="ts">
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();
	const release = $derived(data.release);
</script>

<svelte:head>
	<title>Download Solus for Linux</title>
	<meta name="description" content="Choose the Solus desktop installer for Ubuntu, Debian, or another x64 Linux distribution." />
</svelte:head>

<main class="mx-auto max-w-[880px] px-6 py-14 sm:py-20">
	<h1 class="display text-[clamp(32px,5vw,48px)]">Download Solus for Linux</h1>
	<p class="mt-4 text-[17px] leading-relaxed text-ink-2">
		{#if release}Solus {release.version} ·{/if} Desktop for 64-bit Intel and AMD processors (x64).
	</p>
	{#if release}
		<div class="mt-9 grid gap-4 sm:grid-cols-2">
			{#each [
				{ title: "Ubuntu and Debian", type: ".deb", asset: release.deb, detail: "Open the package in your software installer. Then start Solus from the applications menu." },
				{ title: "Other Linux distributions", type: "AppImage", asset: release.appImage, detail: "Allow the file to run as a program. Launch it directly to keep automatic updates available." },
			] as option (option.type)}
				<section class="flex flex-col items-start rounded-2xl border border-line bg-raised p-6 sm:p-7">
					<h2 class="display text-[23px]">{option.title}</h2>
					<p class="mt-3 mb-6 flex-1 text-[15px] leading-relaxed text-ink-2">{option.detail}</p>
					{#if option.asset}
						<a class="btn btn-dark max-sm:w-full" href={option.asset.url} download>
							Download {option.type}
							<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M6 10l6 6 6-6M5 20h14" /></svg>
						</a>
						<span class="mt-3 text-[13px] text-ink-2">{option.type === ".deb" ? "amd64" : "x86_64"} · {option.asset.size} MB</span>
					{:else}
						<p class="text-[14px] text-ink-2">This package is unavailable for this release.</p>
					{/if}
				</section>
			{/each}
		</div>
		<div class="mt-6 rounded-xl bg-surface p-5 text-[15px] leading-relaxed text-ink-2">
			<h2 class="font-semibold text-ink">Already using an extracted AppImage?</h2>
			Solus cannot replace an extracted copy. After you install the new version, change your shortcut to open the installed app or the new .AppImage file.
		</div>
	{:else}
		<p class="mt-8 text-ink-2">We could not verify the latest Linux packages. Try again later or
			<a class="font-medium text-ink underline underline-offset-4" href="https://github.com/Ashton-Sidhu/solus/releases/latest">check the release files on GitHub</a>.
		</p>
	{/if}
</main>
