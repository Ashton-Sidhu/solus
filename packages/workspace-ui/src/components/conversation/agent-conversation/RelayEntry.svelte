<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Message } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../../contexts";
  import AgentRequestCard from "./AgentRequestCard.svelte";
  import { relayRequests } from "./lib/relay-entry";

  /**
   * The parent's reply to updates from sessions it started. It reads as any
   * reply: the parent names each session in its own words, with the session
   * chip. Below the reply is any question a session still waits on, to answer
   * here (docs/plans/meta-thread.md).
   */
  interface Props {
    /** The row that leads the turn: it names the sessions the reply is about. */
    message: Message;
    tabId: string;
    /** What the turn ran, and the parent's reply. */
    children: Snippet;
  }
  let { message, tabId, children }: Props = $props();

  const session = getWorkspaceContext();
  // Read only while a session waits on the person: a report never walks the transcript.
  const requests = $derived(relayRequests(message.relay ?? [], session.sessionFor(tabId)?.messages ?? []));
</script>

<div class="flex min-w-0 flex-col gap-1.5" data-testid="relay-entry" data-nav-msg-id={message.id}>
  {@render children()}
  {#each requests as { source, ref, request } (source.sessionId)}
    <AgentRequestCard {ref} {request} {tabId} />
  {/each}
</div>
