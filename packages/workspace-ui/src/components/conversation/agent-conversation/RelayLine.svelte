<script lang="ts">
  import type { RelaySource } from "@solus/contracts/session-exchange";
  import AgentAvatar from "../AgentAvatar.svelte";
  import AgentStateMark from "../AgentStateMark.svelte";
  import { formatMessageTime } from "../../../lib/sessionUtils";
  import { relayMark, relayTitle } from "./lib/relay";

  /**
   * The "From" line above a parent's reply to updates from sessions it
   * started: each session, its state, and when the update came
   * (docs/plans/meta-thread.md). The reply below it is the parent's own words.
   */
  interface Props {
    sources: RelaySource[];
    timestamp: number;
  }
  let { sources, timestamp }: Props = $props();
</script>

<div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-chrome-dense text-(--solus-text-tertiary)" data-testid="relay-line">
  <span>From</span>
  {#each sources as source, index (source.sessionId)}
    {@const state = relayMark(source.state)}
    <span class="inline-flex min-w-0 items-center gap-1">
      <AgentAvatar provider={source.provider ?? null} variant="row" />
      <span class="truncate font-medium text-(--solus-text-secondary)">{relayTitle(source)}</span>
      <AgentStateMark mark={state.mark} label={state.label} />{#if index < sources.length - 1}<span aria-hidden="true">,</span>{/if}
    </span>
  {/each}
  <span class="tabular-nums">· {formatMessageTime(timestamp)}</span>
</div>
