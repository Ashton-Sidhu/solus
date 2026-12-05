<script lang="ts">
  import { Hourglass as McpTaskIcon, CircleAlert as AlertIcon } from "@lucide/svelte";
  import { mcpTaskWake } from "@solus/contracts/integrations/mcp-task";
  import type { Message } from "@solus/contracts/types";
  import HostNoticeRow from "./HostNoticeRow.svelte";

  let { message, skipMotion = false }: { message: Message; skipMotion?: boolean } = $props();

  const wake = $derived(mcpTaskWake(message.content));
  const failed = $derived(wake?.outcome === "failed");
</script>

<HostNoticeRow
  {message}
  label="MCP task"
  summary={wake ? `${wake.label} · ${wake.outcome}` : ""}
  attention={failed}
  {skipMotion}
  testid="mcp-task-notice-row"
>
  {#snippet glyph()}
    {#if failed}
      <AlertIcon size={11} aria-hidden="true" />
    {:else}
      <McpTaskIcon size={11} aria-hidden="true" />
    {/if}
  {/snippet}
  {#snippet detail()}
    {#if wake}
      <p class="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words text-transcript-card leading-relaxed text-foreground">{wake.body}</p>
    {/if}
  {/snippet}
</HostNoticeRow>
