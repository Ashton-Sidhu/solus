<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Message } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../../contexts";
  import AgentRequestCard from "./AgentRequestCard.svelte";
  import { relayRequests } from "./lib/relay-entry";

  interface Props {
    message: Message;
    tabId: string;
    children: Snippet;
  }
  let { message, tabId, children }: Props = $props();

  const session = getWorkspaceContext();
  const requests = $derived(relayRequests(message.relay ?? [], session.sessionFor(tabId)?.messages ?? []));
</script>

<div class="flex min-w-0 flex-col gap-1.5" data-testid="relay-entry" data-nav-msg-id={message.id}>
  {@render children()}
  {#each requests as { source, ref, request } (source.sessionId)}
    <AgentRequestCard {ref} {request} {tabId} />
  {/each}
</div>
