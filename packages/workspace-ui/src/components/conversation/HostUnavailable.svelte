<script lang="ts">
  import { ChevronDown as ChevronIcon } from "@lucide/svelte";
  import {
    HOST_READINESS_ACTION_LABELS,
    hostReadinessCopy,
    isWaitingForHost,
    type HostReadinessAction,
  } from "@solus/client-core/host-readiness";
  import { getWorkspaceContext } from "../../contexts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import { Button } from "../ui/button";
  import { runHostReadinessAction } from "./lib/host-readiness-action";

  interface Props {
    serverId: string;
    variant: "whisper" | "card";
  }

  let { serverId, variant }: Props = $props();

  const session = getWorkspaceContext();
  const readiness = $derived(serversStore.readinessFor(serverId));
  const label = $derived(serversStore.hostFor(serverId)?.label ?? "This host");
  const isWaiting = $derived(isWaitingForHost(readiness.readiness));

  let now = $state(Date.now());
  $effect(() => {
    if (variant !== "card") return;
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  const copy = $derived(hostReadinessCopy(readiness, label, now));

  let detailsOpen = $state(false);

  function toggleDetails() {
    detailsOpen = !detailsOpen;
    if (detailsOpen) serversStore.checkConnection(serverId);
  }

  function openHostSettings() {
    session.showSettings("api-access", "click");
    connectionsNav.open(serverId);
  }

  function act(action: HostReadinessAction) {
    runHostReadinessAction(serverId, action);
    if (action === "retry" && detailsOpen) serversStore.checkConnection(serverId);
  }
</script>

{#if variant === "whisper"}
  <p class="flex items-center justify-center gap-2 py-1.5 text-chrome-dense text-(--solus-text-tertiary)" role="status" data-testid="host-status-row">
    <span class="activity-spinner [--activity-icon-size:0.75rem]" aria-hidden="true"></span>
    {copy.headline}…
  </p>
{:else}
  <div class="flex justify-center" data-testid="host-unavailable">
    <div
      class="flex max-h-[60vh] w-full flex-col items-center gap-2 overflow-y-auto rounded-2xl bg-(--solus-input-pill-bg) px-6 py-6 text-center shadow-[shadow:0_0_0_0.0625rem_var(--solus-container-border)]"
      role="status"
      aria-live="polite"
    >
      <h2 class="text-xl font-medium tracking-tight text-balance text-(--solus-text-primary)">
        {isWaiting ? `Trying ${label} again…` : `${copy.headline}.`}
      </h2>
      {#if copy.detail && !isWaiting}
        <p class="text-workspace-chrome text-pretty text-(--solus-text-secondary)">{copy.detail}</p>
      {/if}

      <div class="mt-4 flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          class="text-(--solus-text-secondary)"
          aria-expanded={detailsOpen}
          aria-controls="host-details-{serverId}"
          onclick={toggleDetails}
        >
          Details
          <ChevronIcon class="transition-transform duration-150 {detailsOpen ? 'rotate-180' : ''}" />
        </Button>
        {#if copy.action && !isWaiting}
          <Button size="sm" onclick={() => copy.action && act(copy.action)}>
            {HOST_READINESS_ACTION_LABELS[copy.action]}
          </Button>
        {/if}
      </div>

      {#if detailsOpen}
        {#await import("./HostUnavailableDetails.svelte") then { default: HostUnavailableDetails }}
          <HostUnavailableDetails {serverId} {now} onOpenHostSettings={openHostSettings} />
        {:catch}
          <p class="mt-4 text-chrome-dense text-(--solus-text-secondary)">Solus could not load the details. Reload and try again.</p>
        {/await}
      {/if}
    </div>
  </div>
{/if}
