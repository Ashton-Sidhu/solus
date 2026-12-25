<script lang="ts">
  import { updatesStore } from "../../contexts/updates/updates.store.svelte";
  import { checkAllUpdates } from "../../contexts/updates/check-all-updates";
  import { hostUpdater } from "../../contexts/updates/host-updater.svelte";
  import { eligibleHostUpdates, installAllUpdates } from "../../contexts/updates/update-all-commands";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { formatCheckedAt, updateCommandFor, updateStatusLine } from "./lib/update-status-text";
  import { Button } from "../ui/button";
  import { deviceUpdatesLock } from "./policy/managed-setting.svelte";

  let pending = $state(false);
  const updateState = $derived(updatesStore.state);
  const managedMessage = $derived(updateState.kind === "managed" ? updateState.message : deviceUpdatesLock()?.lines[0] ?? null);
  const command = $derived(updateCommandFor(updateState));
  const hostCount = $derived(eligibleHostUpdates().length);
  const updateCount = $derived(hostCount + Number(updatesStore.isAvailable && updateState.kind === "available" && !managedMessage));
  const releaseDate = $derived(Date.parse(updatesStore.release?.releaseDate ?? ""));
  const appStatus = $derived(updateStatusLine(updateState) + (Number.isFinite(releaseDate) ? ` Released ${formatCheckedAt(releaseDate)}.` : ""));

  async function runCommand() {
    pending = true;
    try {
      if (updateCount) await installAllUpdates();
      else if (!managedMessage && updatesStore.isAvailable && command?.command === "restart") updatesStore.restart();
      else if (!managedMessage && updatesStore.isAvailable && command?.command === "download") await updatesStore.download();
      else await checkAllUpdates();
    } finally {
      pending = false;
      requestInputFocus();
    }
  }
</script>

<Button
  variant={updatesStore.isReady && !updateCount ? "default" : "ghost"}
  size="sm"
  class="h-6.5 max-w-full rounded-full pointer-coarse:tap-area px-2.5 text-workspace-chrome font-normal {updatesStore.isReady
    ? ''
    : 'bg-background text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)] transition-colors hover:bg-[var(--wash-1)] dark:hover:bg-[var(--wash-1)]'}"
  disabled={pending || hostUpdater.isRunning || (!updateCount && (managedMessage !== null || (updatesStore.isAvailable && !command)))}
  title={managedMessage ?? (updatesStore.isAvailable ? appStatus : "Check connected hosts for updates")}
  onclick={runCommand}
>
  <span class="truncate">
    {#if hostUpdater.isRunning}
      Updating…
    {:else if updateCount}
      {updateCount === 1 ? "Install 1 update" : `Install ${updateCount} updates`}
    {:else if updatesStore.isAvailable && updateState.kind === "downloading"}
      Downloading Solus… {Math.round(updateState.percent)}%
    {:else if pending || (updatesStore.isAvailable && updateState.kind === "checking")}
      Checking…
    {:else if managedMessage}
      Updates managed
    {:else if updatesStore.isReady}
      Restart to update
    {:else if updatesStore.isAvailable && command?.command === "download"}
      {command.label}
    {:else}
      Check for updates
    {/if}
  </span>
</Button>
