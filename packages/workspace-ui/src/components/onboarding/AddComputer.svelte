<script lang="ts">
  import { ArrowLeft as BackIcon, Check as CheckIcon, Copy as CopyIcon, Download as DownloadIcon, Monitor as DesktopIcon, Server as ServerIcon } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { desktopDownloadUrl } from "@solus/contracts/remote-machines";
  import type { HostOperatingSystem } from "@solus/contracts/types";
  import { copyText } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { TimelineStep } from "../ui/timeline";
  import { operatingSystemName, thisDevice } from "../servers/lib/pairing-bridge";
  import { desktopInstallTimeline, type AddComputerKind } from "./lib/add-computer";
  import { defaultInstallShell, serverInstallCommand, type InstallShell } from "./lib/server-install-command";
  import { handleRadioGroupKeydown } from "./lib/radio-keys";

  interface Props {
    backLabel?: string;
    onback: () => void;
  }

  let { backLabel = "Your hosts", onback }: Props = $props();

  const KINDS: AddComputerKind[] = ["desktop", "server"];
  const SYSTEMS: HostOperatingSystem[] = ["macos", "windows", "linux"];
  const deviceOs = thisDevice(localApi.getPlatform(), globalThis.navigator?.userAgent ?? "").os;

  let kind = $state<AddComputerKind>("desktop");
  let shell = $state<InstallShell>(defaultInstallShell(deviceOs));
  let downloadOs = $state<HostOperatingSystem>(deviceOs ?? "macos");
  let hasDownloaded = $state(false);
  let isCopied = $state(false);
  let choices = $state<HTMLDivElement | null>(null);

  const command = $derived(serverInstallCommand(shell));
  const steps = $derived(desktopInstallTimeline(hasDownloaded));

  async function copyCommand() {
    if (!command || !(await copyText(command))) return;
    isCopied = true;
    setTimeout(() => (isCopied = false), 1500);
  }
</script>

<button
  type="button"
  class="mb-1 inline-flex items-center gap-1 rounded-sm text-[13px] leading-4.5 text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
  onclick={onback}
><BackIcon size={13} /> {backLabel}</button>

<div bind:this={choices} class="grid grid-cols-1 gap-2.5 pt-2 @min-[34rem]:grid-cols-2" role="radiogroup" aria-label="What to add" tabindex="-1" onkeydown={(event) => void handleRadioGroupKeydown(event, KINDS, kind, (next) => (kind = next), choices)}>
  {#each KINDS as option (option)}
    <button
      type="button"
      role="radio"
      data-kind={option}
      aria-checked={kind === option}
      tabindex={kind === option ? 0 : -1}
      class={[
        "flex min-w-0 items-start gap-2.5 overflow-hidden rounded-lg p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        kind === option ? "border-[1.5px] border-(--solus-text-primary)" : "border border-border hover:border-(--solus-text-secondary)",
      ]}
      onclick={() => (kind = option)}
    >
      <span class="mt-0.5 shrink-0 text-(--solus-text-secondary)">{#if option === "desktop"}<DesktopIcon size={16} />{:else}<ServerIcon size={16} />{/if}</span>
      <span class="flex min-w-0 flex-col gap-0.5">
        <span class="text-[14px] leading-5 font-medium text-(--solus-text-primary)">{option === "desktop" ? "Desktop app" : "Server"}</span>
        <span class="text-[12px] leading-4.25 text-(--solus-text-tertiary)">
          {#if option === "desktop"}
            For a computer you use. Download it, then pair it with a code.
          {:else}
            For a machine with no screen. One command installs Solus.
          {/if}
        </span>
      </span>
    </button>
  {/each}
</div>

{#if kind === "desktop"}
  <ol class="m-0 list-none p-0 pt-4" aria-label="Install the desktop app">
    {#each steps as entry, index (entry.step)}
      {@const isLast = index === steps.length - 1}
      {#if entry.step === "download"}
        <TimelineStep layout="compact" {entry} {isLast} copy={{ title: entry.status === "done" ? "Downloaded" : `Download Solus for ${operatingSystemName(downloadOs)}` }}>
          {#snippet body()}
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1.5">
              <Button href={desktopDownloadUrl(downloadOs)} size="sm" class="h-8 gap-1.5 rounded-md px-3 text-[13px]" onclick={() => (hasDownloaded = true)}>
                <DownloadIcon size={14} /> Download for {operatingSystemName(downloadOs)}
              </Button>
              <span class="text-[12px] leading-4 text-(--solus-text-tertiary)">
                Not on {operatingSystemName(downloadOs)}?
                {#each SYSTEMS.filter((system) => system !== downloadOs) as system, systemIndex (system)}{systemIndex > 0 ? " · " : " "}<button type="button" class="underline underline-offset-2 hover:text-(--solus-text-primary)" onclick={() => (downloadOs = system)}>{operatingSystemName(system)}</button>{/each}
              </span>
            </div>
          {/snippet}
        </TimelineStep>
      {:else if entry.step === "install"}
        <TimelineStep layout="compact" {entry} {isLast} copy={{ title: "Run the installer", detail: "Open the file you downloaded and follow it to the end." }} />
      {:else if entry.step === "open"}
        <TimelineStep layout="compact" {entry} isLast copy={{ title: "Pair it with this browser", detail: "When Solus runs there, it shows under “Found on your network”. Pair it there." }} />
      {/if}
    {/each}
  </ol>
{:else}
  <div class="flex flex-col gap-2 pt-4">
    <p class="m-0 text-[13px] leading-4.5 text-(--solus-text-secondary)">
      Run this on the server. It installs Solus and starts it.
    </p>
    <div class="overflow-hidden rounded-lg bg-(--solus-terminal-bg) shadow-[shadow:0_0_0_0.03125rem_var(--solus-terminal-border)]">
      <div class="flex gap-4 border-b border-(--solus-terminal-border) px-3" role="tablist" aria-label="Operating system">
        {#each [["unix", "macOS · Linux"], ["windows", "Windows"]] as [value, label] (value)}
          <button
            type="button"
            role="tab"
            aria-selected={shell === value}
            class={["border-b-[1.5px] py-2 text-[12px] leading-4", shell === value ? "border-(--solus-terminal-fg) font-medium text-(--solus-terminal-fg)" : "border-transparent text-(--solus-terminal-dim) hover:text-(--solus-terminal-fg)"]}
            onclick={() => (shell = value as InstallShell)}
          >{label}</button>
        {/each}
      </div>
      <div class="flex h-9.5 min-w-0 items-center gap-2 pr-1 pl-3">
        <code class="min-w-0 flex-1 truncate font-mono text-tool-step text-(--solus-terminal-fg)" title={command ?? undefined}>
          {#if command}{command}{:else}<span class="text-(--solus-terminal-dim)">Getting the command…</span>{/if}
        </code>
        <Button
          size="icon-xs"
          variant="ghost"
          class="text-(--solus-terminal-dim) hover:bg-[color:color-mix(in_oklch,var(--solus-terminal-fg)_10%,transparent)] hover:text-(--solus-terminal-fg)"
          aria-label={isCopied ? "Copied" : "Copy the command"}
          title="Copy the command"
          disabled={!command}
          onclick={copyCommand}
        >
          {#if isCopied}<CheckIcon />{:else}<CopyIcon />{/if}
        </Button>
      </div>
    </div>
    <p class="m-0 text-[12px] leading-4 text-(--solus-text-tertiary)">
      Then it shows under “Found on your network”. Pair it there.
    </p>
  </div>
{/if}
