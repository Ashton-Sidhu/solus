<script lang="ts">
  import { AppWindow, ChevronDown, ChevronRight } from "@lucide/svelte";
  import { BROWSER_COMPLETION_STATUS } from "@solus/client-core/browser-completion";
  import ActivityRow from "./ActivityRow.svelte";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";

  let { messageId, start, title }: { messageId: string; start: number; title: string } = $props();

  const disclosure = getTranscriptDisclosure();
  const view = $derived(disclosure.forKey(`browser-completion:${messageId}:${start}`));
</script>

<div class="activity-host" data-conversation-message-content data-conversation-message-id={messageId}>
  <ActivityRow expanded={view.expanded} onToggle={() => { view.expanded = !view.expanded; }} testid="browser-completion-row">
    {#snippet glyph()}<AppWindow aria-hidden="true" />{/snippet}
    {#snippet label()}
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="truncate" {title}>{title}</span>
        {#if view.expanded}
          <ChevronDown class="size-3 shrink-0" aria-hidden="true" />
        {:else}
          <ChevronRight class="size-3 shrink-0" aria-hidden="true" />
        {/if}
      </span>
    {/snippet}
    {#snippet detail()}
      <div class="py-0.5 text-tool-step text-muted-foreground">{BROWSER_COMPLETION_STATUS}</div>
    {/snippet}
  </ActivityRow>
</div>
