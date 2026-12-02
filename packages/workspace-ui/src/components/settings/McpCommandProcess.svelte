<script lang="ts">
  /**
   * The caller's process of one command (docs/plans/mcp-first-class.md §7.7):
   * what the host said, the last standard error, and why a start is off. The add
   * dialog shows the state in words too. In the server card, the header shows the
   * state and the actions (`McpCommandActions`), so this shows only what they do not.
   */
  import { ChevronRight, CircleCheck, LoaderCircle } from "@lucide/svelte";
  import type { Integration } from "@solus/contracts/integration-types";
  import { mcpStore } from "../../contexts/mcp";

  interface Props {
    serverId: string;
    integration: Integration;
    mayRunCommands: boolean;
    /** In the server card: the header has the state and the actions, so the reason a start is off shows here. */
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
  <div class="flex flex-col gap-2" data-testid="command-process" data-state={status.state}>
    {#if !inCard}
      <p role="status" class="flex items-center gap-2 text-workspace-chrome {status.tone === 'error' ? 'text-(--solus-status-error)' : status.tone === 'ready' ? 'text-foreground' : 'text-(--solus-text-secondary)'}">
        {#if status.state === "starting"}<LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" />{/if}
        {#if status.tone === "ready"}<CircleCheck size={14} class="shrink-0 text-(--solus-status-complete)" aria-hidden="true" />{/if}
        {status.label}
      </p>
    {/if}
    {#if status.detail}
      <p class="break-words text-chrome-dense text-(--solus-text-secondary)">{status.detail}</p>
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
