<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    Blocks as BlocksIcon,
    CalendarClock as CalendarClockIcon,
    ChevronDown as ChevronDownIcon,
    Forward as ForwardIcon,
    MessagesSquare as MessagesSquareIcon,
  } from "@lucide/svelte";
  import type { PromptSender } from "@solus/contracts/types";
  import { getSurfaceContext } from "../../contexts";
  import { runHost } from "../../contexts/workspace/run-location";
  import { agentConversationMeta } from "./agent-conversation/agent-conversation-meta.store.svelte";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { promptSenderLabel, promptSummary } from "./lib/user-message";
  import SenderLink from "./SenderLink.svelte";

  interface Props {
    sender: PromptSender;
    messageId: string;
    text: string;
    tabId?: string;
    body: Snippet;
  }
  let { sender, messageId, text, tabId, body }: Props = $props();

  const session = getSurfaceContext().workspace;
  const view = $derived(getTranscriptDisclosure().forKey(`sender:${messageId}`));
  const serverId = $derived(session && tabId ? runHost(session.sessionFor(tabId)?.run) : undefined);

  $effect(() => {
    if (sender.kind !== "agent" || sender.hostId || !session || !tabId) return;
    return agentConversationMeta.retain(sender.sessionId, session.apiFor(tabId), serverId);
  });
  const agentMeta = $derived(sender.kind === "agent" ? agentConversationMeta.metaFor(sender.sessionId) : undefined);
  const forwarded = $derived(sender.kind === "agent" ? sender.forwarded : undefined);
  const senderName = $derived(promptSenderLabel(sender, agentMeta?.customTitle || agentMeta?.slug || undefined));
  const label = $derived(forwarded ? (forwarded.author ? `Forwarded from ${forwarded.author}` : "Forwarded message") : senderName);
  const summary = $derived(promptSummary(text));

</script>

<div class="relative flex w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-2xl px-3 py-2 text-sm pointer-coarse:min-h-11">
  <button
    type="button"
    aria-expanded={view.expanded}
    aria-label="{label}: {summary}"
    onclick={() => (view.expanded = !view.expanded)}
    class="absolute inset-0 cursor-pointer rounded-2xl focus-visible:outline-2 focus-visible:outline-(--solus-accent-border-medium)"
  ></button>
  {#if forwarded}
    <ForwardIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  {:else if sender.kind === "agent"}
    <MessagesSquareIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  {:else if sender.kind === "service"}
    <BlocksIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  {:else}
    <CalendarClockIcon size={16} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
  {/if}
  <SenderLink {sender} {serverId} class="relative min-w-0 truncate text-(--solus-text-tertiary) {forwarded && view.expanded ? 'flex-1' : 'max-w-1/2 shrink-0'}">{label}</SenderLink>
  {#if !forwarded || !view.expanded}
    <span class="pointer-events-none min-w-0 flex-1 truncate text-(--solus-text-primary)">{summary}</span>
  {/if}
  <ChevronDownIcon
    size={14}
    class="pointer-events-none ml-auto shrink-0 text-(--solus-text-tertiary) transition-transform duration-150 motion-reduce:transition-none {view.expanded ? 'rotate-180' : ''}"
    aria-hidden="true"
  />
</div>
{#if view.expanded}
  <div class="px-3 pb-2.5">
    {@render body()}
    {#if forwarded?.assignment}
      <div class="mt-3 border-t border-border pt-2">
        <div class="mb-1 truncate text-xs font-medium text-(--solus-text-tertiary)">Assignment from {senderName}</div>
        <div class="text-sm whitespace-pre-wrap text-(--solus-text-secondary)">{forwarded.assignment}</div>
      </div>
    {/if}
    {#if sender.kind === "service" && sender.for}
      <p class="mt-1.5 text-right text-xs text-(--solus-text-tertiary)">For {sender.for.displayName}</p>
    {/if}
  </div>
{/if}
