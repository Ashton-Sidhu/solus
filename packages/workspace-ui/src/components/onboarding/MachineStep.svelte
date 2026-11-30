<script lang="ts">
  /**
   * Where your agents run, step 1 of the cloud flow (docs/plans/
   * one-page-onboarding.md decision 5): the organization's cloud host,
   * preselected and sized, or the person's own computer, linked with one
   * command. The host starts in the background while the person goes on.
   */
  import { Check as CheckIcon, Copy as CopyIcon } from "@lucide/svelte";
  import { onMount, tick } from "svelte";
  import { copyText } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { serversStore } from "../../contexts";
  import * as Select from "../ui/select";
  import ChoiceRow from "./ChoiceRow.svelte";
  import { cloudOnboardingStore as cloud } from "./cloud-onboarding.store.svelte";
  import { defaultSize, reachability, sizeSummary } from "./lib/cloud-compute";
  import { hostLinkCommand } from "./lib/host-link-command";
  import { radioArrowKey } from "./lib/radio-keys";
  import { onboardingStore as store } from "./onboarding.store.svelte";

  const targets = $derived((["cloud", "own"] as const).filter((target) => store.machineTargets[target]));
  let group = $state<HTMLDivElement | null>(null);

  const cloudHost = $derived(cloud.choices.cloudHost);
  const own = $derived(store.ownMachine);
  const catalog = $derived(cloud.managedHostCatalog);
  const sizes = $derived(catalog?.sizes ?? []);
  const size = $derived(sizes.find((entry) => entry.id === store.sizeId) ?? defaultSize(catalog));
  const linkCommand = $derived(cloud.linkCode ? hostLinkCommand(cloud.linkCode) : null);

  /** "Your own computer" with no machine yet needs the command; it is ready without a click. */
  const needsLinkCommand = $derived(store.machineTarget === "own" && store.machineTargets.own && !own);
  let isCopied = $state(false);

  async function copyCommand() {
    if (!linkCommand || !(await copyText(linkCommand))) return;
    isCopied = true;
    setTimeout(() => (isCopied = false), 1500);
  }

  onMount(() => {
    void serversStore.refreshDirectory().then(() => cloud.dialMachines());
  });

  // WHY: fetching the link code is a side effect of the choice; a failure stops here until Continue retries.
  $effect(() => {
    if (needsLinkCommand && !cloud.linkCode && !cloud.linkError && !cloud.isRequestingLinkCode) void cloud.requestLinkCode();
  });

  async function onGroupKeydown(event: KeyboardEvent) {
    const next = radioArrowKey(event.key, targets, store.machineTarget);
    if (!next) return;
    event.preventDefault();
    store.chooseMachineTarget(next);
    await tick();
    group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }
</script>

{#if !store.machineTargets.cloud && !store.machineTargets.own}
  <p class="m-0 py-2 text-[13px] leading-4.5 text-(--solus-text-tertiary)">Your organization has no machine you can use yet. Ask an owner to add a cloud host or allow your own computers.</p>
{/if}
<div bind:this={group} role="radiogroup" aria-label="Where your agents run" tabindex="-1" onkeydown={onGroupKeydown}>
  {#if store.machineTargets.cloud}
  <ChoiceRow
    title="Cloud host"
    detail={cloudHost ? `${cloudHost.label} · ${reachability(cloudHost)}` : "Solus runs it. Works while you’re away."}
    isChosen={store.machineTarget === "cloud"}
    onchoose={() => store.chooseMachineTarget("cloud")}
  >
    {#snippet trailing()}
      {#if !cloudHost && sizes.length > 1 && size}
        <Select.Root type="single" value={size.id} onValueChange={(value) => (store.sizeId = value)}>
          <Select.Trigger aria-label="Cloud host size" class="h-7.5 rounded-md px-3 text-[13px]">{sizeSummary(size)}</Select.Trigger>
          <!-- The onboarding page is a z-[10005] layer; the menu opens above it. -->
          <Select.Content class="z-[10010]">
            {#each sizes as entry (entry.id)}
              <Select.Item value={entry.id} label={sizeSummary(entry)} />
            {/each}
          </Select.Content>
        </Select.Root>
      {/if}
    {/snippet}
  </ChoiceRow>
  {/if}
  {#if store.machineTargets.own}
  <ChoiceRow
    title="Your own computer"
    detail={own ? `${own.label} · ${reachability(own)}` : "Install Solus there and link it with one command"}
    isChosen={store.machineTarget === "own"}
    onchoose={() => store.chooseMachineTarget("own")}
  />
  {/if}
</div>

{#if needsLinkCommand && (linkCommand || !cloud.linkError)}
  <div class="pb-2 pl-7.5">
    <div class="flex h-9 min-w-0 items-center gap-2 rounded-lg bg-(--solus-terminal-bg) pr-1 pl-3 shadow-[shadow:0_0_0_0.03125rem_var(--solus-terminal-border)]">
      <code class="min-w-0 flex-1 truncate font-mono text-tool-step text-(--solus-terminal-fg)" title={linkCommand ?? undefined}>
        {#if linkCommand}{linkCommand}{:else}<span class="text-(--solus-terminal-dim)">Getting the command…</span>{/if}
      </code>
      <Button
        size="icon-xs"
        variant="ghost"
        class="text-(--solus-terminal-dim) hover:bg-[color:color-mix(in_oklch,var(--solus-terminal-fg)_10%,transparent)] hover:text-(--solus-terminal-fg)"
        aria-label={isCopied ? "Copied" : "Copy the command"}
        title="Copy the command"
        disabled={!linkCommand}
        onclick={copyCommand}
      >
        {#if isCopied}<CheckIcon />{:else}<CopyIcon />{/if}
      </Button>
    </div>
  </div>
{/if}
{#if cloud.linkError || cloud.hostError}
  <p class="m-0 pl-7.5 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{cloud.linkError ?? cloud.hostError}</p>
{/if}
