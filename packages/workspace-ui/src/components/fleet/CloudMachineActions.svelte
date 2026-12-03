<script lang="ts">
  /** Icon-only lifecycle actions for a cloud machine (Start, Restart, Stop, Delete,
   *  and optionally Open), with tooltips and an inline delete confirmation. */
  import { ArrowUpRight, LoaderCircle, Play, RotateCw, Square, Trash2, X } from "@lucide/svelte";
  import type { KnownHostUplink } from "@solus/client-core/known-host";
  import { managedHostsStore } from "../../contexts";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";

  interface Props {
    serverId: string;
    label: string;
    hasManagedCompute: boolean;
    managedState?: KnownHostUplink["managedState"];
    showDelete?: boolean;
    onOpen?: () => void;
  }

  let {
    serverId,
    label,
    hasManagedCompute,
    managedState,
    showDelete = true,
    onOpen,
  }: Props = $props();

  let confirmingServerId = $state<string | null>(null);
  const isConfirmingDelete = $derived(confirmingServerId === serverId);
  const busyAction = $derived(managedHostsStore.busy?.serverId === serverId ? managedHostsStore.busy.action : null);
  const isBusy = $derived(busyAction !== null);
  const isStopped = $derived(managedState === "stopped" || managedState === "stopping");
  const isProvisioning = $derived(managedState === "provisioning");
  const isDeleting = $derived(managedState === "deleting" || busyAction === "delete");
  const deleteLabel = $derived(hasManagedCompute ? `Delete ${label}` : `Remove ${label}`);

  async function confirmDelete() {
    const deleted = await managedHostsStore.delete(serverId);
    if (deleted) confirmingServerId = null;
  }
</script>

{#if isConfirmingDelete}
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          disabled={isBusy}
          aria-label="Cancel delete"
          onclick={() => (confirmingServerId = null)}
        >
          <X size={14} />
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content value="Cancel" />
  </Tooltip.Root>
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="destructive"
          size="icon-sm"
          class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          disabled={isBusy}
          aria-label={`Confirm ${deleteLabel.toLowerCase()}`}
          onclick={() => void confirmDelete()}
        >
          {#if isDeleting}
            <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />
          {:else}
            <Trash2 size={14} />
          {/if}
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content value={hasManagedCompute ? `Delete ${label} and its disk` : `Remove ${label}`} />
  </Tooltip.Root>
{:else}
  {#if hasManagedCompute && !isDeleting}
    {#if isStopped}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="outline"
              size="icon-sm"
              class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={isBusy}
              aria-label={busyAction === "start" ? `Starting ${label}` : `Start ${label}`}
              onclick={() => void managedHostsStore.start(serverId)}
            >
              {#if busyAction === "start"}
                <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />
              {:else}
                <Play size={14} />
              {/if}
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={busyAction === "start" ? "Starting…" : "Start"} />
      </Tooltip.Root>
    {:else if !isProvisioning}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="outline"
              size="icon-sm"
              class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={isBusy}
              aria-label={busyAction === "restart" ? `Restarting ${label}` : `Restart ${label}`}
              onclick={() => void managedHostsStore.restart(serverId)}
            >
              <RotateCw size={14} class={busyAction === "restart" ? "animate-spin motion-reduce:animate-none" : undefined} />
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={busyAction === "restart" ? "Restarting…" : "Restart"} />
      </Tooltip.Root>
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="outline"
              size="icon-sm"
              class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              disabled={isBusy}
              aria-label={busyAction === "stop" ? `Stopping ${label}` : `Stop ${label}`}
              onclick={() => void managedHostsStore.stop(serverId)}
            >
              {#if busyAction === "stop"}
                <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />
              {:else}
                <Square size={12} />
              {/if}
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={busyAction === "stop" ? "Stopping…" : "Stop"} />
      </Tooltip.Root>
    {/if}
  {/if}
  {#if showDelete}
    <Tooltip.Root>
      <Tooltip.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="outline"
            size="icon-sm"
            class="pointer-coarse:min-h-11 pointer-coarse:min-w-11 hover:border-destructive/40 hover:text-destructive"
            disabled={isBusy || isDeleting}
            aria-label={deleteLabel}
            onclick={() => (confirmingServerId = serverId)}
          >
            {#if isDeleting}
              <LoaderCircle size={14} class="animate-spin motion-reduce:animate-none" />
            {:else}
              <Trash2 size={14} />
            {/if}
          </Button>
        {/snippet}
      </Tooltip.Trigger>
      <Tooltip.Content value={hasManagedCompute ? "Delete" : "Remove"} />
    </Tooltip.Root>
  {/if}
  {#if onOpen}
    <Tooltip.Root>
      <Tooltip.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="outline"
            size="icon-sm"
            class="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            aria-label={`Open ${label}`}
            onclick={onOpen}
          >
            <ArrowUpRight size={14} />
          </Button>
        {/snippet}
      </Tooltip.Trigger>
      <Tooltip.Content value="Open" />
    </Tooltip.Root>
  {/if}
{/if}
