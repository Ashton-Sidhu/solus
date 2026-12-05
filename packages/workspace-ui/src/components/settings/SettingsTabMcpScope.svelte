<script lang="ts">
  import { untrack } from "svelte";
  import { LoaderCircle } from "@lucide/svelte";
  import type { IntegrationPlace } from "@solus/contracts/integration-types";
  import { mcpPlaceKey } from "@solus/client-core/mcp-scope";
  import { mcpStore } from "../../contexts/mcp";
  import { Button } from "../ui/button";
  import SettingsTabMcp from "./SettingsTabMcp.svelte";

  interface Props {
    serverId: string;
    hostLabel: string;
    searchQuery?: string;
    place: IntegrationPlace | null;
  }
  let { serverId, hostLabel, searchQuery = "", place }: Props = $props();

  const read = $derived(place ? mcpStore.places.readOf(serverId, place) : undefined);
  const scope = $derived(read?.kind === "loaded" ? read.scope : null);

  $effect(() => {
    const hostId = serverId;
    const target = place;
    if (target) untrack(() => void mcpStore.places.ensure(hostId, target, true));
  });
</script>

{#if !place}
  <SettingsTabMcp {serverId} {hostLabel} {searchQuery} scope={null} />
{:else if scope}
  {#key mcpPlaceKey(place)}
    <SettingsTabMcp {serverId} {hostLabel} {searchQuery} {scope} />
  {/key}
{:else if read?.kind === "failed"}
  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
    <p role="alert" class="text-workspace-chrome text-(--solus-status-error)">{read.message}</p>
    <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={() => { if (place) void mcpStore.places.ensure(serverId, place, true); }}>Retry</Button>
  </div>
{:else}
  <p role="status" class="flex items-center justify-center gap-2 p-6 text-workspace-chrome text-muted-foreground">
    <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />Loading MCP servers…
  </p>
{/if}
