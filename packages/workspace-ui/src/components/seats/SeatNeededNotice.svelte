<script lang="ts">
  import type { AgentId } from "@solus/contracts/types";
  import { seatProviderOf, seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";

  interface Props {
    serverId: string;
    provider: AgentId | null | undefined;
  }

  let { serverId, provider }: Props = $props();
  const ownerDocument = getOwnerWindow().document;

  const seatProvider = $derived(seatProviderOf(provider));
  const needed = $derived(!!seatProvider && seatsStore.needsSeat(serverId, seatProvider));

  $effect(() => {
    if (!seatProvider) return;
    void seatsStore.refreshFor(serverId);
  });

  let wasNeeded = false;
  $effect(() => {
    const now = needed;
    if (wasNeeded && !now && (!ownerDocument.activeElement || ownerDocument.activeElement === ownerDocument.body)) {
      requestInputFocus();
    }
    wasNeeded = now;
  });
</script>

{#if needed && seatProvider}
  <div
    class="mx-1 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 py-1"
    data-testid="seat-needed-notice"
  >
    <div class="flex items-center gap-2 text-workspace-chrome text-(--solus-text-secondary)">
      <ProviderMark mark={providerMark(seatProvider)} transparent />
      <span class="min-w-0 text-pretty">
        Connect to start chatting.
      </span>
    </div>
    {#await import("./SeatConnectPanel.svelte") then { default: SeatConnectPanel }}
      <SeatConnectPanel {serverId} provider={seatProvider} compact />
    {/await}
  </div>
{/if}
