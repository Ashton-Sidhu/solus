<script lang="ts">
  import { getWorkspaceContext } from "../../../contexts";
  import { runHost } from "../../../contexts/workspace/run-location";
  import AgentRequestCard from "./AgentRequestCard.svelte";
  import { agentConversationMeta } from "./agent-conversation-meta.store.svelte";
  import { agentConversationTitle, openAgentSession, type ChildRequest } from "./lib/agent-conversation";

  interface Props {
    tabId: string;
    requests: ChildRequest[];
  }
  let { tabId, requests }: Props = $props();

  const session = getWorkspaceContext();
  const current = $derived(requests[0]);
  const ref = $derived(current?.ref);
  const title = $derived(ref ? agentConversationTitle(ref, agentConversationMeta.metaFor(ref.sessionId)) : "");

  function openChild() {
    if (!ref) return;
    const caller = session.sessionFor(tabId);
    void openAgentSession(
      ref,
      agentConversationMeta.metaFor(ref.sessionId)?.provider ?? ref.provider,
      ref.serverId ?? runHost(caller?.run),
      caller?.id,
      {
        resume: (resumed, opts) => session.opening.resumeSession(resumed, opts),
        openInSplit: (openedTabId) => session.openTabAsSurface(openedTabId),
      },
    );
  }
</script>

{#if current && ref}
  <div class="flex min-w-0 flex-col pt-1" data-testid="child-request-slot">
    <div class="flex min-w-0 items-center gap-2 px-1 text-transcript-meta text-(--muted-foreground)">
      <button
        type="button"
        class="min-w-0 truncate rounded-sm text-(--solus-text-secondary) hover:text-(--foreground) hover:underline focus-visible:outline-2 focus-visible:outline-(--ring)"
        title="Open {title}"
        onclick={openChild}
      >{title}</button>
      <span class="shrink-0">asks</span>
      <span class="flex-1"></span>
      {#if requests.length > 1}<span class="shrink-0 tabular-nums">1 of {requests.length}</span>{/if}
    </div>
    {#key current.key}
      <AgentRequestCard {ref} request={current.request} {tabId} />
    {/key}
  </div>
{/if}
