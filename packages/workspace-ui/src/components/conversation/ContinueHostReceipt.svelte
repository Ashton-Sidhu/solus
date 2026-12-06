<script lang="ts">
  import { Check, Minus } from "@lucide/svelte";
  import { continueHostOutcome } from "@solus/contracts/session-continuation";
  import type { Message } from "@solus/contracts/types";

  let { message }: { message: Message } = $props();
  const outcome = $derived(message.questionAnswer ? continueHostOutcome(message.questionAnswer.answers) : null);
</script>

{#if outcome}
  <p
    class="my-2 flex min-w-0 items-center gap-1.5 text-transcript-meta text-(--muted-foreground)"
    data-testid="continue-host-receipt"
    data-conversation-message-id={message.id}
  >
    {#if outcome.kind === "chosen"}
      <Check size={14} class="shrink-0" aria-hidden="true" />
      <span class="min-w-0 truncate">Continue on another host · Continued on {outcome.label}</span>
    {:else}
      <Minus size={14} class="shrink-0" aria-hidden="true" />
      <span class="min-w-0 truncate">Continue on another host · Stayed here</span>
    {/if}
  </p>
{/if}
