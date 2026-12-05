<script lang="ts">
  import type { SeatProvider } from "@solus/contracts/seats";
  import { seatsStore } from "../../contexts/seats/seats.store.svelte";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import { connectPanelCopy } from "./lib/seat-copy";
  import { nextPanelControl, panelKeepsKey } from "./lib/connect-panel-keys";

  interface Props {
    serverId: string;
    provider: SeatProvider;
    agentLabel: string;
    modelLabels: readonly string[];
  }

  let { serverId, provider, agentLabel, modelLabels }: Props = $props();

  const copy = $derived(connectPanelCopy(provider, agentLabel, modelLabels));
  const error = $derived(seatsStore.verificationFor(serverId, provider) ? undefined : seatsStore.errorFor(serverId, provider));
  let panel: HTMLElement | null = $state(null);

  $effect(() => {
    void seatsStore.refreshFor(serverId);
  });

  function controls(): HTMLElement[] {
    return panel ? Array.from(panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")) : [];
  }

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
  {#await import("./SeatConnectPanel.svelte") then { default: SeatConnectPanel }}
    <SeatConnectPanel {serverId} {provider} signInLabel={copy.signIn} />
  {/await}
  {#if error}
    <p class="m-0 max-w-90 text-pretty text-(--solus-status-error)" role="alert">{error}</p>
  {/if}
</div>
