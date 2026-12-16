<script lang="ts">
  import { tick } from "svelte";
  import { Play, RotateCcw, Square, X } from "@lucide/svelte";
  import type { CommandProcessActionKind, CommandProcessStatus } from "@solus/contracts/integrations/command-server";
  import type { Integration } from "@solus/contracts/integration-types";
  import { Button } from "../ui/button";
  import * as Tooltip from "../ui/tooltip";
  import { mcpStore } from "../../contexts/mcp";

  interface Props {
    serverId: string;
    integration: Integration;
    status: CommandProcessStatus;
    isOpen: boolean;
  }

  let { serverId, integration, status, isOpen }: Props = $props();

  let rootEl = $state<HTMLDivElement | null>(null);

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const isOffline = $derived(!!hostState?.isDisconnected);
  const actions = $derived(isOpen ? status.actions : status.actions.slice(0, 1));
  const ICONS = { start: Play, "start-again": Play, "test-again": RotateCcw, stop: Square, cancel: X } satisfies { [kind in CommandProcessActionKind]: typeof Play };

  async function run(kind: CommandProcessActionKind) {
    await hostState?.processes.run(integration.id, kind);
    await tick();
    rootEl?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }
</script>

{#if actions.length > 0}
  <div bind:this={rootEl} class="flex shrink-0 items-center gap-1.5 @max-[30rem]/mcp:mr-auto {isOpen ? '' : 'justify-end @min-[44rem]/mcp:w-28'}">
    {#each actions as action (action.kind)}
      {@const Icon = ICONS[action.kind]}
      {@const isStart = action.kind === "start" || action.kind === "start-again"}
      {@const isTest = action.kind === "test-again"}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant={isStart ? "default" : isTest ? "ghost" : "outline"} size={isTest ? "icon-sm" : "sm"}
              class={isTest ? "text-(--solus-text-secondary) pointer-coarse:tap-area" : "text-workspace-chrome pointer-coarse:min-h-11"}
              disabled={!action.isEnabled || isOffline} aria-label="{action.label} {integration.name}"
              aria-describedby={isOpen && !action.isEnabled ? `command-blocked-${integration.id}` : undefined}
              onclick={() => run(action.kind)}>
              <Icon size={16} aria-hidden="true" />
              {#if !isTest}{action.kind === "start" ? "Start" : action.label}{/if}
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={action.label} />
      </Tooltip.Root>
    {/each}
  </div>
{/if}
