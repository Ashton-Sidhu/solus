<script lang="ts">
  import { isSolusApiId } from "@solus/contracts/uplink";
  import { serversStore } from "../../contexts";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import HostCombobox from "./HostCombobox.svelte";
  import { hostOptionOf, noHostOption } from "./lib/host-options";

  let { sourceId = $bindable(), disabled = false }: { sourceId: string | null; disabled?: boolean } = $props();

  const NONE = "none";
  const sources = $derived(hostDisplay.rows(
    serversStore.executionServers.filter((server) => server.readiness === "ready" && !isSolusApiId(server.id)),
    (server) => server.id,
    true,
  ));
  const options = $derived([
    ...sources.map((server) => hostOptionOf(server, serversStore)),
    noHostOption(NONE, "None, start with defaults"),
  ]);
</script>

{#if sources.length > 0}
  <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="use-settings-from">
    <div class="min-w-0 text-workspace-chrome">
      <p class="m-0 text-foreground">Use settings from</p>
      <p class="m-0 text-pretty text-chrome-dense text-(--solus-text-secondary)">Copied once. Accounts need a sign-in on the new host.</p>
    </div>
    <HostCombobox
      label="Use settings from"
      {options}
      selected={[sourceId ?? NONE]}
      onSelect={(id) => (sourceId = id === NONE ? null : id)}
      canPin
      {disabled}
    />
  </div>
{/if}
