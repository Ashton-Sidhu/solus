<script lang="ts">
  import { untrack } from "svelte";
  import { connectionsStore, serversStore } from "../../contexts";
  import AddMachinePage from "../fleet/AddMachinePage.svelte";
  import FleetView from "../fleet/FleetView.svelte";
  import HostDetail from "./HostDetail.svelte";
  import { connectionsNav } from "./connections-nav.svelte";

  const host = $derived(
    serversStore.servers.find((server) => server.id === connectionsNav.hostId) ??
      null,
  );

  $effect(() => {
    const targetServerId = host?.id;
    if (!targetServerId) return;
    return untrack(() => connectionsStore.watchServerMetadata(targetServerId));
  });
</script>

{#if connectionsNav.isAdding}
  <AddMachinePage />
{:else if host}
  <HostDetail {host} />
{:else}
  <FleetView />
{/if}
