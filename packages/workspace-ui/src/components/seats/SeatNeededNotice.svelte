<script lang="ts">
  /**
   * Under an agent session that failed (`AgentConversationCard`): the agent it
   * ran may have no seat of this member's on its host. A composer needs none of
   * this: its Send connects first (`ConnectToSendButton`). The connect flow is
   * the one Settings and the refusal card use.
   */
  import type { AgentId } from "@solus/contracts/types";
  import { cloudAgentSeatsStore as cloudSeats, usesCloudAgentSeats } from "../../contexts/seats/cloud-agent-seats.store.svelte";
  import { seatProviderOf, seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";

  interface Props {
    /** The host the session ran on. */
    serverId: string;
    /** The agent the session ran. */
    provider: AgentId | null | undefined;
  }

  let { serverId, provider }: Props = $props();

  const seatProvider = $derived(seatProviderOf(provider));
  const cloud = $derived(usesCloudAgentSeats(serverId));
  const needed = $derived(!!seatProvider && (cloud ? cloudSeats.connected(seatProvider) === false : seatsStore.needsSeat(serverId, seatProvider)));

  // Cloud connections come from the account; personal-host seats come from the host.
  $effect(() => {
    if (!seatProvider) return;
    if (cloud) return cloudSeats.watch();
    void seatsStore.refreshFor(serverId);
  });

  // Connected: the notice goes, and with it the control that held focus.
  // Typing is the next step, so a caret left on nothing goes to the composer.
  // Keyed on the seat, not on a turn starting: that is no action of the reader's.
  let wasNeeded = false;
  $effect(() => {
    const now = needed;
    if (wasNeeded && !now && (!document.activeElement || document.activeElement === document.body)) {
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
    <!-- The connect flow loads only when a seat is needed. -->
    {#await import("./SeatConnectPanel.svelte") then { default: SeatConnectPanel }}
      <SeatConnectPanel {serverId} provider={seatProvider} compact />
    {/await}
  </div>
{/if}
