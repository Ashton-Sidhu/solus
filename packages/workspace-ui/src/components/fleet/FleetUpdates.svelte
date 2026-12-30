<script lang="ts">
  import { ChevronRight, CircleArrowUp, Info, Server } from "@lucide/svelte";
  import { hostUpdater } from "../../contexts/updates/host-updater.svelte";
  import { hostUpdatesStore } from "../../contexts/updates/host-updates.store.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import ProviderLogo from "../servers/ProviderLogo.svelte";
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import { fleetStore } from "./fleet.store.svelte";
  import type { FleetMachine } from "./lib/fleet-model";
  import type { FleetMachineUpdates } from "./lib/fleet-updates";

  let { machines }: { machines: FleetMachine[] } = $props();

  let open = $state(false);
  // A running check clears each result, so the list stays as it was until the check ends.
  let checked = $state.raw<FleetMachineUpdates[] | null>(null);

  const updates = $derived(checked ?? fleetStore.updatesOf(machines));
  const rows = $derived(updates.flatMap((machine) => machine.rows));
  const installable = $derived(rows.filter((row) => row.to && row.canInstall).length);
  const available = $derived(rows.filter((row) => row.to).length);
  const unchecked = $derived(rows.filter((row) => row.checkError).length);

  async function checkAgain() {
    const failed = updates.filter((machine) => machine.rows.some((row) => row.checkError)).map((machine) => machine.serverId);
    checked = updates;
    try {
      await hostUpdatesStore.checkHosts(failed);
    } finally {
      checked = null;
    }
  }

  function updateAll() {
    open = false;
    fleetStore.updateHosts(updates.map((machine) => machine.serverId));
  }

  function openMachine(machine: FleetMachineUpdates) {
    open = false;
    connectionsNav.open(machine.serverId, machine.rows.some((row) => row.target !== "solus") ? "providers" : "overview");
  }
</script>

{#if updates.length}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="ghost" size="sm" class="gap-2.5 tabular-nums aria-expanded:bg-muted pointer-coarse:min-h-11">
          {#if available}
            <span class="inline-flex items-center gap-1.5"><CircleArrowUp size={14} />{available} {available === 1 ? "update" : "updates"}</span>
          {/if}
          {#if unchecked}
            <span class="inline-flex items-center gap-1.5 text-muted-foreground"><Info size={14} />{unchecked} not checked</span>
          {/if}
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" sideOffset={6} collisionPadding={8} class="w-[min(26rem,calc(100vw-2rem))] gap-0 p-0" aria-label="Updates">
      <div class="max-h-[min(26rem,60vh)] overflow-y-auto py-1.5">
        {#each updates as machine (machine.serverId)}
          <section class="px-1.5 not-first:mt-1 not-first:border-t not-first:border-border/60 not-first:pt-1">
            <button
              type="button"
              class="flex w-full min-w-0 items-center gap-1 overflow-hidden rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:min-h-11"
              aria-label="Open {machine.host}"
              onclick={() => openMachine(machine)}
            >
              <span class="min-w-0 truncate font-medium">{machine.host}</span>
              <ChevronRight size={12} class="shrink-0" />
            </button>
            <ul>
              {#each machine.rows as row (row.target)}
                <li class="flex items-start gap-2.5 px-2 py-1.5">
                  {#if row.target === "solus"}
                    <span class="flex size-5 shrink-0 items-center justify-center" aria-hidden="true"><Server size={15} /></span>
                  {:else}
                    <ProviderLogo provider={row.target} />
                  {/if}
                  <div class="min-w-0 flex-1">
                    <div class="flex min-h-5 flex-wrap items-center justify-between gap-x-3">
                      <span class="font-medium text-foreground">{row.label}</span>
                      {#if row.to}
                        <span class="text-muted-foreground tabular-nums">{row.from ? `${row.from} → ` : ""}<span class="text-foreground">{row.to}</span></span>
                      {:else}
                        <span class="inline-flex items-center gap-1.5 text-muted-foreground tabular-nums">{row.from}<Info size={14} aria-hidden="true" /></span>
                      {/if}
                    </div>
                    {#if row.to && !row.canInstall && row.remediation}
                      <p class="text-xs text-pretty wrap-anywhere text-muted-foreground">{row.remediation}</p>
                    {/if}
                    {#if row.checkError}
                      <p class="text-xs text-pretty wrap-anywhere text-muted-foreground">{row.to ? "Could not check for a newer version." : "Could not check for updates."} {row.checkError}</p>
                    {/if}
                  </div>
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </div>
      <div class="flex items-center justify-end gap-1.5 border-t border-border/60 p-2">
        {#if unchecked}
          <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={checked !== null} onclick={checkAgain}>{checked ? "Checking…" : "Check again"}</Button>
        {/if}
        {#if installable}
          <Button size="sm" class="pointer-coarse:min-h-11" disabled={checked !== null || hostUpdater.isRunning} onclick={updateAll}>
            {hostUpdater.isRunning ? "Updating…" : installable === 1 ? "Install 1 update" : `Install ${installable} updates`}
          </Button>
        {/if}
      </div>
    </Popover.Content>
  </Popover.Root>
{/if}
