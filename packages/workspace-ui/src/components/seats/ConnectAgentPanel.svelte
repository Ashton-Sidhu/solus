<script lang="ts">
  /**
   * The model picker's connect panel (design E2): it stands in place of the
   * model and reasoning columns while the chosen agent is not connected for this
   * person on this host. The sign-in is the one every seat surface uses
   * (`SeatConnectPanel`): its code steps, Antigravity's own form, the token
   * fallback, and their errors. Once the host says the agent is connected, the
   * picker shows its columns again.
   */
  import type { SeatProvider } from "@solus/contracts/seats";
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { cloudAgentSeatsStore as cloudSeats, usesCloudAgentSeats } from "../../contexts/seats/cloud-agent-seats.store.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import { connectPanelCopy } from "./lib/seat-copy";
  import { nextPanelControl, panelKeepsKey } from "./lib/connect-panel-keys";

  interface Props {
    serverId: string;
    provider: SeatProvider;
    /** The agent as the picker names it. */
    agentLabel: string;
    /** The agent's current models, by label. */
    modelLabels: readonly string[];
  }

  let { serverId, provider, agentLabel, modelLabels }: Props = $props();

  const copy = $derived(connectPanelCopy(provider, agentLabel, modelLabels));
  const cloud = $derived(usesCloudAgentSeats(serverId));
  const error = $derived(cloud ? cloudSeats.error : seatsStore.verificationFor(serverId, provider) ? undefined : seatsStore.errorFor(serverId, provider));
  let panel: HTMLElement | null = $state(null);

  // The connect flow reads the seat's state: where a sign-in stands, and its code steps.
  $effect(() => {
    if (!cloud) void seatsStore.refreshFor(serverId);
  });

  function controls(): HTMLElement[] {
    return panel ? Array.from(panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")) : [];
  }

  // ← from the rail lands on the panel: its first control takes the focus.
  function onfocus(event: FocusEvent) {
    if (event.target === panel) controls()[0]?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const inTextField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (!panelKeepsKey(event.key, inTextField)) return;
    event.stopPropagation();
    if (inTextField || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const list = controls();
    list[nextPanelControl(list.length, target ? list.indexOf(target) : 0, event.key)]?.focus();
  }
</script>

<!-- The picker moves between columns by `data-picker-column`: the panel is the
     column beside the rail while it shows. -->
<div
  bind:this={panel}
  role="group"
  aria-label={copy.title}
  tabindex="-1"
  data-picker-column="model"
  data-picker-value="connect"
  class="flex min-w-0 flex-1 flex-col items-start justify-center gap-4 px-8 py-7 outline-none"
  {onfocus}
  {onkeydown}
>
  <span class="flex size-10 shrink-0 items-center justify-center rounded-[0.625rem] bg-(--solus-accent-soft)" aria-hidden="true">
    <ProviderMark mark={providerMark(provider)} size={20} transparent />
  </span>
  <div class="flex flex-col gap-1">
    <h3 class="m-0 text-base font-semibold tracking-[-0.01em] text-(--solus-text-primary)">{copy.title}</h3>
    <p class="m-0 max-w-90 text-pretty text-(--solus-text-tertiary)">{copy.detail}</p>
  </div>
  <!-- The connect flow loads only when a panel shows. -->
  {#await import("./SeatConnectPanel.svelte") then { default: SeatConnectPanel }}
    <SeatConnectPanel {serverId} {provider} signInLabel={copy.signIn} />
  {/await}
  {#if error}
    <p class="m-0 max-w-90 text-pretty text-(--solus-status-error)" role="alert">{error}</p>
  {/if}
</div>
