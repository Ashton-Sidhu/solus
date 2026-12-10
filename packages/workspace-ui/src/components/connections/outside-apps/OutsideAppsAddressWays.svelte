<script lang="ts">
  import { Check as CheckIcon, CircleAlert as AlertIcon, LoaderCircle as SpinnerIcon } from "@lucide/svelte";
  import type { AppAddressSource } from "@solus/contracts/host-api";
  import { connectionsStore } from "../../../contexts";
  import { hosts } from "../../../contexts/hosts/hosts.svelte";
  import { Button } from "../../ui/button";
  import { hostSettingsStore } from "../../../contexts/app/host-settings.store.svelte";
  import { appAddressTestText, tailscaleCard, tailscaleWay, type AppAddressReach } from "../lib/app-addresses";
  import { outsideApps } from "./outside-apps.svelte";
  import OutsideAppsOwnAddress from "./OutsideAppsOwnAddress.svelte";

  interface Props {
    serverId: string;
    hostName: string;
    reach: AppAddressReach;
    currentSource?: AppAddressSource | null;
  }

  let { serverId, hostName, reach, currentSource = null }: Props = $props();

  const isTailscaleCurrent = $derived(currentSource === "tailscale-funnel" || currentSource === "tailscale-serve");
  const isOwnCurrent = $derived(currentSource === "custom");

  let isAddingAddress = $state(false);
  let isConfirmingRemove = $state(false);

  const host = $derived(hosts.get(serverId));
  const mayReachLocally = $derived(host.me.may("host.local.reach"));
  const tailscaleStatus = $derived(connectionsStore.appTailscaleFor(serverId) ?? null);
  const tailscale = $derived(tailscaleCard(tailscaleWay(tailscaleStatus, mayReachLocally), tailscaleStatus, reach, hostName));
  const tailscaleError = $derived(connectionsStore.appTailscaleErrorFor(serverId) ?? tailscaleStatus?.error ?? null);
  const isTailscaleBusy = $derived(connectionsStore.appTailscaleBusyServerId === serverId);
  const tailscaleFeature = $derived(reach === "internet" ? "Funnel" : "Serve");

  const mayChangeSettings = $derived(host.me.may("host.admin"));
  const ownAddress = $derived(connectionsStore.appEndpointFor(serverId)?.addresses.find((address) => address.source === "custom") ?? null);
  const ownTest = $derived(connectionsStore.appAddressTestsFor(serverId).custom);
  const ownTestText = $derived(ownAddress ? appAddressTestText(ownTest, ownAddress.url) : null);
  const isOwnReachable = $derived(ownTest?.kind === "done" && ownTest.reachable);
  const isRemoving = $derived(hostSettingsStore.isSaving(serverId, "publicAddress"));

  async function removeOwnAddress() {
    if (await outsideApps.saveAndTestPublicAddress(serverId, "")) isConfirmingRemove = false;
  }

</script>

{#snippet way(title: string, isCurrent: boolean, summary: import("svelte").Snippet, action: import("svelte").Snippet, below?: import("svelte").Snippet)}
  <div class={["flex flex-col gap-3 rounded-[0.625rem] px-3 py-3", isCurrent && "bg-muted"]}>
    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div class="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
        <span class="truncate text-[0.875rem] leading-4.5 font-medium text-(--solus-text-primary)">{title}</span>
        {@render summary()}
      </div>
      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {#if isCurrent}
          <span class="inline-flex items-center gap-1 text-chrome-dense font-medium text-(--solus-status-complete)"><CheckIcon size={13} strokeWidth={2.5} aria-hidden="true" />In use</span>
        {/if}
        {@render action()}
      </div>
    </div>
    {@render below?.()}
  </div>
{/snippet}

{#snippet line(text: string)}
  <span class="text-chrome-dense text-pretty text-(--solus-text-tertiary) select-text">{text}</span>
{/snippet}

{#snippet tailscaleSummary()}
  {#if tailscaleError && !isTailscaleBusy}
    <span role="alert" class="flex items-start gap-1.5 text-chrome-dense text-pretty text-(--solus-text-secondary) select-text">
      <AlertIcon size={14} class="mt-px shrink-0 text-(--solus-status-error)" aria-hidden="true" />{tailscaleError}
    </span>
  {:else}
    {@render line(isTailscaleCurrent ? "A public address from Tailscale. No account needed." : tailscale.summary)}
  {/if}
{/snippet}
{#snippet ownSummary()}
  {#if isConfirmingRemove && ownAddress}
    {@render line(`Remove ${ownAddress.url}? Cloud apps that use it stop reaching ${hostName}.`)}
  {:else if ownAddress}
    <span class="truncate font-mono text-[0.75rem] leading-4.5 text-(--solus-text-secondary) select-text">{ownAddress.url}</span>
    {#if ownTestText}
      <span role={isOwnReachable || ownTest?.kind === "running" ? "status" : "alert"} class={["text-chrome-dense", isOwnReachable ? "text-(--solus-status-complete)" : ownTest?.kind === "running" ? "text-(--solus-text-tertiary)" : "text-(--solus-status-error)"]}>{ownTestText}</span>
    {/if}
  {:else}
    {@render line(mayChangeSettings ? "A proxy or tunnel you run, over https." : `Ask the owner of ${hostName} to add one.`)}
  {/if}
{/snippet}

{#snippet tailscaleAction()}
  {#if isTailscaleCurrent && !isTailscaleBusy}
  {:else if isTailscaleBusy || tailscale.action === "turn-on"}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={connectionsStore.appTailscaleBusyServerId !== null} onclick={() => void outsideApps.turnOnTailscale(serverId, reach)}>
      {#if isTailscaleBusy}<SpinnerIcon class="motion-safe:animate-spin" />Turning on {tailscaleFeature}…{:else}Turn on {tailscaleFeature}{/if}
    </Button>
  {:else if tailscale.action === "check"}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void outsideApps.check(serverId)}>Check again</Button>
  {/if}
{/snippet}

{#snippet ownAction()}
  {#if !mayChangeSettings}
  {:else if isConfirmingRemove}
    <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" disabled={isRemoving} onclick={() => (isConfirmingRemove = false)}>Keep</Button>
    <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" disabled={isRemoving} onclick={() => void removeOwnAddress()}>{isRemoving ? "Removing…" : "Remove"}</Button>
  {:else if ownAddress}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" aria-expanded={isAddingAddress} onclick={() => (isAddingAddress = !isAddingAddress)}>Change</Button>
    <Button variant="destructive" size="sm" class="pointer-coarse:min-h-11" disabled={isAddingAddress} onclick={() => (isConfirmingRemove = true)}>Remove</Button>
  {:else}
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" aria-expanded={isAddingAddress} onclick={() => (isAddingAddress = !isAddingAddress)}>Add address</Button>
  {/if}
{/snippet}

{#snippet ownForm()}
  {#if isAddingAddress}
    <div><OutsideAppsOwnAddress {serverId} onDone={() => (isAddingAddress = false)} /></div>
  {/if}
{/snippet}

<div class="flex flex-col gap-1">
  {@render way(reach === "internet" ? "Tailscale Funnel" : "Tailscale", isTailscaleCurrent, tailscaleSummary, tailscaleAction)}
  {@render way("Your own address", isOwnCurrent, ownSummary, ownAction, ownForm)}
</div>
