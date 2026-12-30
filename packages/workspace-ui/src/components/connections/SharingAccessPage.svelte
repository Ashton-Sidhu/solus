<script lang="ts">
  import { untrack } from "svelte";
  import { connectionsStore, serversStore } from "../../contexts";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { sharingAccessRights } from "./lib/sharing-access";
  import OutsideAppsDirectory from "./outside-apps/OutsideAppsDirectory.svelte";
  import HostDetailAccess from "./HostDetailAccess.svelte";
  import HostAvailabilitySection from "./HostAvailabilitySection.svelte";
  import SharingDevices from "./SharingDevices.svelte";
  import SharedSessionsSection from "./SharedSessionsSection.svelte";

  let { serverId }: { serverId: string } = $props();

  const rights = $derived(sharingAccessRights(hosts.get(serverId).serverInfoRecord ?? null, (permission) => hosts.get(serverId).me.may(permission)));

  const isConnected = $derived(serversStore.readinessFor(serverId).readiness === "ready");

  $effect(() => {
    const targetServerId = serverId;
    return untrack(() => connectionsStore.watchServerMetadata(targetServerId));
  });
</script>

{#if rights.hasPairing}
  <HostAvailabilitySection {serverId} canChangeNetwork={rights.canChangeNetwork} />
{/if}
{#if rights.showsOutsideApps}
  <OutsideAppsDirectory {serverId} readsGrants={rights.showsPairedDevices} />
{/if}
<SharingDevices {serverId} showsPairCode={rights.showsPairCode} showsApprovals={rights.showsApprovals} showsPairedDevices={rights.showsPairedDevices} />
{#if rights.showsSharedSessions && isConnected && hosts.get(serverId).supports("shareSessionLinks")}
  <SharedSessionsSection {serverId} />
{/if}
<HostDetailAccess {serverId} hasPairing={rights.hasPairing} canChangeNetwork={rights.canChangeNetwork} />
