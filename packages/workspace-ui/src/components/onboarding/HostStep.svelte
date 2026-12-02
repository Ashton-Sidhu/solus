<script lang="ts">
  /**
   * Step 2 of a web client that a host serves (one-page-onboarding decision 13):
   * the page's server. It connects with no step in most cases. When it asks for a
   * code, it pairs here with the order of everywhere else: without a code first
   * (shown in grey after it fails, as the reason), then SSH where a paired server
   * can run it, then a code. Add a computer installs another one (decision 11).
   */
  import { ArrowLeft as BackIcon, Check as CheckIcon, LoaderCircle as SpinnerIcon, X as TriedIcon } from "@lucide/svelte";
  import { serversStore } from "../../contexts";
  import { Button } from "../ui/button";
  import HostPairingPanel from "../servers/HostPairingPanel.svelte";
  import { hostOnboardingStore as pairing } from "../servers/host-onboarding.store.svelte";
  import AddComputer from "./AddComputer.svelte";
  import { onboardingStore as store } from "./onboarding.store.svelte";
  import { pageHostStore as pageHost } from "./page-host.store.svelte";

  let { onconnected }: { onconnected?: () => void } = $props();

  const target = $derived(pairing.isEmbedded ? pairing.pairingTarget : null);
  const hasTriedWithoutCode = $derived(pairing.pairingView !== "connecting");

  // WHY $effect: the scan is a subscription that follows the list on screen. Discovery scans
  // through the connected server while "Found on your network" shows, and stops after.
  $effect(() => {
    if (store.isAddingComputer && store.isPageHostConnected) return serversStore.showNearby();
  });

  // WHY $effect: when the page's server finishes pairing on this step, move straight on to
  // Agents without making the person click Continue again.
  $effect(() => {
    if (pageHost.address && store.isPageHostConnected && !store.isAddingComputer && !target) {
      onconnected?.();
    }
  });
</script>

{#if target}
  {#if store.isPageHostConnected}
    <button
      type="button"
      class="mb-2 inline-flex items-center gap-1 rounded-sm text-[13px] leading-4.5 text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
      onclick={() => pairing.close()}
    ><BackIcon size={13} /> Add a computer</button>
  {/if}
  {#if hasTriedWithoutCode}
    <p class="m-0 flex items-center gap-2.5 pb-3 text-[13px] leading-4.5 text-(--solus-text-tertiary)">
      <span class="flex size-4 shrink-0 items-center justify-center rounded-full bg-(--solus-surface-hover)"><TriedIcon size={9} strokeWidth={3.4} aria-hidden="true" /></span>
      Without a code · {target.name} does not know this browser yet
    </p>
  {/if}
  <HostPairingPanel {target} />
{:else if store.isAddingComputer}
  <AddComputer mode="pair" backLabel="Your host" onback={() => store.closeAddComputer()} />
{:else if store.isPageHostConnected}
  <p class="m-0 flex items-center gap-2 py-1 text-[13px] leading-4.5 text-(--solus-text-secondary)">
    <CheckIcon size={14} strokeWidth={2.6} class="text-(--solus-status-live)" aria-hidden="true" />
    {store.pageHostName}<span class="sr-only">, connected</span>
  </p>
{:else if pageHost.error}
  <div class="flex flex-wrap items-center gap-3 py-1">
    <p class="m-0 min-w-0 flex-1 text-[13px] leading-4.5 text-(--solus-status-error)" role="alert">{pageHost.error}</p>
    <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => void pageHost.startPairing()}>Try again</Button>
  </div>
{:else}
  <p class="m-0 flex items-center gap-2 py-1 text-[13px] leading-4.5 text-(--solus-text-tertiary)">
    <SpinnerIcon size={14} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    {store.pageHostName}<span class="sr-only">, connecting</span>
  </p>
{/if}

{#if store.isPageHostConnected && !target}
  {#if store.isAddingComputer && serversStore.nearbyHosts.length > 0}
    <div class="pt-4 text-[12px] leading-4 font-medium text-(--solus-text-tertiary)">Found on your network</div>
    {#each serversStore.nearbyHosts as host (host.server.installationId)}
      <div class="flex min-h-11 items-center gap-3.5">
        <span class="flex min-w-0 flex-1 flex-col gap-px">
          <span class="truncate text-[14px] leading-5 font-medium text-(--solus-text-primary)">{host.server.name}</span>
          <span class="truncate font-mono text-[12px] leading-4 text-(--solus-text-tertiary)">{host.server.host}:{host.server.port}</span>
        </span>
        <Button variant="outline" size="sm" class="h-7.5 rounded-md px-3 text-[13px]" onclick={() => pairing.openForDiscovered(host.server, { isEmbedded: true })}>Pair</Button>
      </div>
    {/each}
  {/if}
  {#if !store.isAddingComputer}
    <p class="m-0 pt-3 text-[13px] leading-4.5 text-(--solus-text-tertiary)">
      Want your agents on another computer?
      <button
        type="button"
        class="rounded-sm font-medium text-(--solus-text-primary) underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        onclick={() => store.openAddComputer()}
      >Install Solus on it →</button>
    </p>
  {/if}
{/if}
