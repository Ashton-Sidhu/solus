<script lang="ts">
  import { ChevronRight, CircleCheck, LoaderCircle } from "@lucide/svelte";
  import type { Integration } from "@solus/contracts/integration-types";
  import { mcpStore } from "../../contexts/mcp";

  interface Props {
    serverId: string;
    integration: Integration;
    mayRunCommands: boolean;
    inCard?: boolean;
  }

  let { serverId, integration, mayRunCommands, inCard = false }: Props = $props();

  const hostState = $derived(mcpStore.integrations.states.get(serverId));
  const status = $derived(hostState?.processes.statusOf(integration, hostState.connections.get(integration.id), mayRunCommands));
  const processError = $derived(hostState?.processes.errorOf(integration.id));
  const blockedReason = $derived(inCard ? status?.blockedReason : null);
  const hasContent = $derived(!!status && (!inCard || !!status.detail || !!processError || !!blockedReason || !!status.stderrTail));
</script>

{#if status && hasContent}
  <div class="flex min-w-0 flex-col gap-2 {inCard ? 'flex-1 @max-[52rem]:order-last @max-[52rem]:basis-full' : ''}" data-testid="command-process" data-state={status.state}>
    {#if !inCard}
      <p role="status" class="flex items-center gap-2 text-workspace-chrome {status.tone === 'error' ? 'text-(--solus-status-error)' : status.tone === 'ready' ? 'text-foreground' : 'text-(--solus-text-secondary)'}">
        {#if status.state === "starting"}<LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" />{/if}
        {#if status.tone === "ready"}<CircleCheck size={14} class="shrink-0 text-(--solus-status-complete)" aria-hidden="true" />{/if}
        {status.label}
      </p>
    {/if}
    {#if status.detail}
      <p class="text-chrome-dense text-muted-foreground [overflow-wrap:anywhere]">{status.detail}</p>
    {/if}
    {#if processError}
      <p role="alert" class="break-words text-chrome-dense text-(--solus-status-error)">{processError}</p>
    {/if}
    {#if blockedReason}
      <p id="command-blocked-{integration.id}" class="text-chrome-dense text-(--solus-text-secondary)">{blockedReason}</p>
    {/if}
    {#if status.stderrTail}
      <details class="group text-chrome-dense">
        <summary class="-ml-1 flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md px-1 text-(--solus-text-secondary) outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
          <ChevronRight size={14} class="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />Standard error
        </summary>
        <pre class="mt-1 max-h-48 overflow-auto rounded-lg bg-muted p-2.5 font-mono text-chrome-dense whitespace-pre-wrap break-words text-foreground">{status.stderrTail}</pre>
      </details>
    {/if}
  </div>
{/if}
