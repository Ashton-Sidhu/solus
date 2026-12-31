<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { hostUpdatesStore } from "../../contexts/updates/host-updates.store.svelte";
  import { mayManageUpdates } from "../../contexts/updates/check-all-updates";
  import { onMount } from "svelte";
  import {
    RefreshCw as ArrowsClockwiseIcon,
    ChevronRight as CaretRightIcon,
    HardDrive as DesktopTowerIcon,
    Plus as PlusIcon,
    Wifi as WifiHighIcon,
  } from "@lucide/svelte";
  import {
    discoveredServerUrl,
    serversStore,
    type ServerItem,
  } from "../../contexts";
  import { isCloudHost, managedHostStateLabel } from "./lib/managed-host";
  import { Button } from "../ui/button";
  import SettingsSection from "../settings/SettingsSection.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import { relativeTime } from "../../lib/relative-time";
  import { hostReadinessSummary } from "./lib/host-onboarding";
  import { hostSetupStore } from "./host-setup.store.svelte";
  import { hostOnboardingStore } from "./host-onboarding.store.svelte";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import LocalHostSetting from "../connections/LocalHostSetting.svelte";
  import { localHostStore } from "../../contexts/connections/local-host.store.svelte";
  import WslDistroRows from "./WslDistroRows.svelte";
  import FoundHostsSection from "./FoundHostsSection.svelte";
  import HostBalancingSection from "../connections/HostBalancingSection.svelte";
  import { addWslDistroStore } from "./add-wsl-distro.store.svelte";

  let { showHidden }: { showHidden: boolean } = $props();

  onMount(() => {
    void serversStore.refreshDirectory();
    void hostSetupStore.probeUnprobedOnline(serversStore.executionServers);
    return serversStore.showNearby();
  });

  const wslHostId = $derived(addWslDistroStore.defaultWindowsHostId);
  const hasNearby = $derived(
    serversStore.nearbyHosts.length > 0 || (!!wslHostId && addWslDistroStore.addableDistros(wslHostId).length > 0),
  );

  function hostAddress(url: string | undefined): string {
    return (url ?? "").replace(/^[a-z]+:\/\//, "").replace(/\/$/, "");
  }

  function hostNotice(server: ServerItem): string | null {
    if (server.readiness !== "ready") return serversStore.readinessLabelFor(server.id);
    const managedState = managedHostStateLabel(server.uplink);
    if (managedState) return managedState;
    if (
      hostSetupStore.hasProbed(server.id) &&
      !hostReadinessSummary(hostSetupStore.stepsFor(server.id)).ready
    ) return "Needs setup";
    const unchecked = mayManageUpdates(server.id) ? hostUpdatesStore.failedChecksFor(server.id).flatMap(({ target }) => target ?? []) : [];
    return [
      hostUpdatesStore.pendingCountFor(server.id) && "Update available",
      unchecked.length && `${unchecked.join(", ")} not checked`,
    ].filter(Boolean).join(" · ") || null;
  }
</script>

<SettingsSection label="Hosts">
  {#snippet action()}
    <Button
      variant="outline"
      size="sm"
      class="-my-1 pointer-coarse:min-h-11"
      onclick={() => serversStore.openAddServer()}
    >
      <PlusIcon size={13} weight="bold" />
      Add host
    </Button>
  {/snippet}

  {#if serversStore.servers.length === 0 && serversStore.unreadHosts.length === 0}
    <p class="px-4 py-6 text-center text-xs text-(--solus-text-tertiary)">
      No hosts have been added yet.
    </p>
  {:else}
    {#each hostDisplay.rows(serversStore.servers, (host) => host.id, showHidden) as server (server.id)}
      <div class="flex items-center gap-1 pr-3">
        <button
          type="button"
          data-host-row={server.id}
          class="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors [@media(hover:hover)]:hover:bg-muted"
          onclick={() => connectionsNav.open(server.id)}
        >
          <span
            class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)"
          >
            {#if server.local}
              <DesktopTowerIcon size={15} />
            {:else}
              <HostOperatingSystemIcon os={server.os} cloud={isCloudHost(server.uplink)} size={15} />
            {/if}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-workspace-chrome font-medium text-(--solus-text-primary)">
              {server.label}
            </span>
            <span class="mt-0.5 block truncate text-chrome-dense text-(--solus-text-tertiary)">
              {hostAddress(server.url || server.routes[0]?.url)}
            </span>
          </span>
          {#if hostNotice(server)}
            <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">{hostNotice(server)}</span>
          {/if}
          <CaretRightIcon size={13} class="shrink-0 text-(--solus-text-quaternary)" />
        </button>
        <Button variant="ghost" size="sm" aria-label={`${hostDisplay.has("pinned", server.id) ? "Unpin" : "Pin"} ${server.label}`} onclick={() => hostDisplay.toggle("pinned", server.id)}>{hostDisplay.has("pinned", server.id) ? "Unpin" : "Pin"}</Button>
        <Button variant="ghost" size="sm" aria-label={`${hostDisplay.has("hidden", server.id) ? "Show" : "Hide"} ${server.label}`} onclick={() => hostDisplay.toggle("hidden", server.id)}>{hostDisplay.has("hidden", server.id) ? "Show" : "Hide"}</Button>
      </div>
    {/each}
    {#each serversStore.unreadHosts as unread (unread.answer)}
      {#if unread.state === "loading"}
        <p role="status" class="px-4 py-3 text-chrome-dense text-(--solus-text-tertiary)">{unread.text}</p>
      {:else}
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors [@media(hover:hover)]:hover:bg-muted"
          onclick={() => serversStore.retryHosts(unread.answer)}
        >
          <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)">
            <ArrowsClockwiseIcon size={15} />
          </span>
          <span class="min-w-0 flex-1 truncate text-workspace-chrome text-(--solus-text-primary)">{unread.text}</span>
          <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">Retry</span>
        </button>
      {/if}
    {/each}
  {/if}
</SettingsSection>

<FoundHostsSection />
<HostBalancingSection />
{#if localHostStore.canSwitch}
  <LocalHostSetting />
{/if}

<SettingsSection label="Nearby">
  {#snippet action()}
    <Button
      variant="outline"
      size="sm"
      class="-my-1 pointer-coarse:min-h-11"
      disabled={serversStore.discoveryBusy}
      onclick={() => void serversStore.scanForServers()}
    >
      <ArrowsClockwiseIcon
        size={13}
        class={serversStore.discoveryBusy ? "animate-spin" : ""}
      />
      {serversStore.discoveryBusy ? "Scanning…" : "Scan again"}
    </Button>
  {/snippet}

  {#each serversStore.nearbyHosts as host (host.server.hostId)}
    <div class="flex items-center gap-3 px-4 py-3">
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-hover) text-(--solus-text-tertiary)"
      >
        <WifiHighIcon size={15} />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-workspace-chrome font-medium text-(--solus-text-primary)">
          {host.server.name}
        </p>
        <p class="mt-0.5 truncate text-chrome-dense text-(--solus-text-tertiary)">
          {hostAddress(discoveredServerUrl(host.server))} · seen {relativeTime(host.lastSeenAt)}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        class="shrink-0 pointer-coarse:min-h-11"
        aria-label={`Connect to ${host.server.name}`}
        onclick={() => hostOnboardingStore.openForDiscovered(host.server)}
      >
        Connect
      </Button>
    </div>
  {/each}

  {#if wslHostId}
    <WslDistroRows hostId={wslHostId} />
  {/if}

  <div class="px-4 py-3">
    <p class="text-pretty text-[0.875em] leading-5 text-(--solus-text-tertiary)">
      {#if !hasNearby}
        No nearby hosts found.
      {/if}
      A host must have <em class="font-medium not-italic text-(--solus-text-secondary)"
        >Allow remote connections</em
      > turned on to be discoverable.
      <button
        type="button"
        class="text-(--solus-accent) hover:underline"
        onclick={() => serversStore.openAddServer()}
      >
        Add one by address
      </button>
      instead.
    </p>
  </div>
</SettingsSection>
