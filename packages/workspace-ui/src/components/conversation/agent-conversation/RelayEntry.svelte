<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Message } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../../contexts";
  import AgentAvatar from "../AgentAvatar.svelte";
  import AgentRequestCard from "./AgentRequestCard.svelte";
  import RelayChips from "./RelayChips.svelte";
  import RelaySubject from "./RelaySubject.svelte";
  import { relayTone } from "./lib/relay";
  import { relayRequests } from "./lib/relay-entry";

  /**
   * One entry of the meta thread: the parent's message about sessions it
   * started. The session's avatar heads a rail that runs down the whole entry;
   * beside it are the head (the session chip, what it did, when), the parent's
   * own words, what the session linked during the turn, and any question it
   * still waits on, to answer here. The rail is the session chip's hue for a
   * report, red for a failure, and the accent when the entry needs the person
   * (docs/plans/meta-thread.md).
   */
  interface Props {
    /** The row that leads the turn: a system row with `relay`. */
    message: Message;
    tabId: string;
    /** The rest of the turn: the parent's words and what the turn ran. */
    children: Snippet;
  }
  let { message, tabId, children }: Props = $props();

  const session = getWorkspaceContext();
  const sources = $derived(message.relay ?? []);
  const tone = $derived(relayTone(sources));
  // Read only while a session waits on the person: a report never walks the transcript.
  const requests = $derived(relayRequests(sources, session.sessionFor(tabId)?.messages ?? []));
</script>

<div class="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3" data-testid="relay-entry" data-tone={tone} data-nav-msg-id={message.id}>
  <div class="flex flex-col items-center">
    <span class="flex -space-x-1.5">
      {#each sources.slice(0, 3) as source (source.sessionId)}
        <AgentAvatar provider={source.provider ?? null} />
      {/each}
    </span>
    <span
      aria-hidden="true"
      class="mt-1.5 w-0.5 flex-1 rounded-full {tone === 'needs-you'
        ? 'bg-[color-mix(in_oklch,var(--solus-accent)_45%,transparent)]'
        : tone === 'failed'
          ? 'bg-[color-mix(in_oklch,var(--destructive)_40%,transparent)]'
          : 'bg-[color-mix(in_oklch,oklch(0.62_0.11_262)_30%,transparent)]'}"
    ></span>
  </div>
  <div class="flex min-w-0 flex-col gap-1.5">
    <RelaySubject {sources} timestamp={message.timestamp} />
    {@render children()}
    {#each sources as source (source.sessionId)}
      <RelayChips {source} {tabId} />
    {/each}
    {#each requests as { source, ref, request } (source.sessionId)}
      <AgentRequestCard {ref} {request} {tabId} />
    {/each}
  </div>
</div>
