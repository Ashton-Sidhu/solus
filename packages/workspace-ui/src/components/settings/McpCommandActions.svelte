<script lang="ts">
  /**
   * The actions of a command's process (docs/plans/mcp-first-class.md §7.7) as
   * icons in its card's header, beside the state they change. Each names its
   * action in its tooltip and to a screen reader. Stop and Cancel stay on for a
   * person without `host.admin`; the card says why the others are off.
   */
  import { tick } from "svelte";
  import { Play, RotateCcw, Square, X } from "@lucide/svelte";
  import type { CommandProcessActionKind } from "@solus/contracts/integrations/command-server";
  import type { Integration } from "@solus/contracts/integration-types";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import { mcpStore } from "../../contexts/mcp";

  interface Props {
    serverId: string;
    integration: Integration;
    mayRunCommands: boolean;
  }

  let { serverId, integration, mayRunCommands }: Props = $props();

  let rootEl = $state<HTMLDivElement | null>(null);

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const isOffline = $derived(!!hostState?.isDisconnected);
  const status = $derived(hostState?.processes.statusOf(integration, hostState.connections.get(integration.id), mayRunCommands));
  const ICONS = { start: Play, "start-again": Play, "test-again": RotateCcw, stop: Square, cancel: X } satisfies { [kind in CommandProcessActionKind]: typeof Play };

  async function run(kind: CommandProcessActionKind) {
    await hostState?.processes.run(integration.id, kind);
    // The next control the person needs takes the focus: the new main action.
    await tick();
    rootEl?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }
</script>

{#if status && status.actions.length > 0}
  <div bind:this={rootEl} class="flex shrink-0 items-center gap-0.5">
    {#each status.actions as action (action.kind)}
      {@const Icon = ICONS[action.kind]}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="text-(--solus-text-secondary) pointer-coarse:tap-area"
              disabled={!action.isEnabled || isOffline} aria-label="{action.label} {integration.name}"
              aria-describedby={!action.isEnabled ? `command-blocked-${integration.id}` : undefined}
              onclick={() => run(action.kind)}><Icon size={16} /></Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={action.label} />
      </Tooltip.Root>
    {/each}
  </div>
{/if}
