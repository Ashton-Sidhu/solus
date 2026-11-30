<script lang="ts">
  import type { RelaySource } from "@solus/contracts/session-exchange";
  import { sessionReferenceHref } from "@solus/contracts/session-link";
  import AgentStateMark from "../AgentStateMark.svelte";
  import MarkdownLink from "../MarkdownLink.svelte";
  import { formatMessageTime } from "../../../lib/sessionUtils";
  import { relayMark, relayTitle } from "./lib/relay";

  /**
   * The head of the parent's message about sessions it started: each session
   * as the session chip that every session reference uses, what it did, and
   * when: "Mobile reported back · 11:21 AM" (docs/plans/meta-thread.md). The
   * chip opens the session. A mark shows only where the person must look, so
   * none reads as a status of the parent's words.
   */
  interface Props {
    sources: RelaySource[];
    timestamp: number;
  }
  let { sources, timestamp }: Props = $props();
</script>

<div class="flex min-h-6 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-chrome-dense text-(--solus-text-tertiary)" data-testid="relay-subject">
  {#each sources as source, index (source.sessionId)}
    {@const state = relayMark(source.state)}
    <span class="inline-flex min-w-0 items-center gap-1.5">
      {#if source.provider}
        <MarkdownLink href={sessionReferenceHref({ sessionId: source.sessionId, provider: source.provider, title: relayTitle(source), cwd: "", ...(source.serverId && { serverId: source.serverId }) })}>{relayTitle(source)}</MarkdownLink>
      {:else}
        <span class="truncate font-medium text-(--solus-text-secondary)">{relayTitle(source)}</span>
      {/if}
      <span class="shrink-0">{state.verb}</span>
      {#if source.state !== "completed"}<AgentStateMark mark={state.mark} label={state.verb} />{/if}{#if index < sources.length - 1}<span aria-hidden="true">,</span>{/if}
    </span>
  {/each}
  <span class="tabular-nums">· {formatMessageTime(timestamp)}</span>
</div>
