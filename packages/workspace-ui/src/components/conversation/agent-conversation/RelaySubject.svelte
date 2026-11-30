<script lang="ts">
  import type { RelaySource } from "@solus/contracts/session-exchange";
  import { getSurfaceContext } from "../../../contexts";
  import { runHost } from "../../../contexts/workspace/run-location";
  import AgentLinkRow from "../AgentLinkRow.svelte";
  import { formatMessageTime } from "../../../lib/sessionUtils";
  import RelayChips from "./RelayChips.svelte";
  import { openAgentSession } from "./lib/agent-conversation";
  import { relayLink, relayTitle } from "./lib/relay";

  /**
   * The head of the parent's message about sessions it started: each session
   * as the agent card's row shows it, with what it did and when ("Reported
   * back · 11:21 AM") and what it linked during the turn. The parent's own
   * words follow at once, as its reply to the person: the row says what the
   * message is about, never who speaks (docs/plans/meta-thread.md). A click
   * opens the session; Cmd-click opens it beside this conversation. With no
   * workspace (a session record), the rows only show.
   */
  interface Props {
    /** The row's id: the message rail's stop for this update. */
    messageId: string;
    sources: RelaySource[];
    timestamp: number;
    tabId?: string;
  }
  let { messageId, sources, timestamp, tabId }: Props = $props();

  const workspace = getSurfaceContext().workspace;
  const callerServerId = $derived(workspace && tabId ? runHost(workspace.sessionFor(tabId)?.run) : undefined);
  const time = $derived(formatMessageTime(timestamp));

  function open(source: RelaySource, split: boolean) {
    if (!workspace || !source.provider) return;
    void openAgentSession(
      { sessionId: source.sessionId, cwd: "" },
      source.provider,
      source.serverId ?? callerServerId,
      {
        resume: (resumed, opts) => workspace.opening.resumeSession(resumed, opts),
        openInSplit: () => workspace.openChatSurface(source.sessionId),
      },
      { split },
    );
  }
</script>

<!-- The row's own inset is pulled back, so its avatar lines up with the words below. -->
<div class="-mx-2 flex min-w-0 flex-col" data-testid="relay-subject" data-nav-msg-id={messageId}>
  {#each sources as source (source.sessionId)}
    {@const link = relayLink(source.state)}
    {@const canOpen = !!workspace && !!source.provider}
    <AgentLinkRow
      provider={source.provider ?? ""}
      {link}
      title={relayTitle(source)}
      detail="{link.label} · {time}"
      ariaLabel="Open {relayTitle(source)}"
      data-state={link.standing}
      onOpen={canOpen ? () => open(source, false) : undefined}
      onOpenSecondary={canOpen ? () => open(source, true) : undefined}
    >
      {#snippet below()}
        {#if workspace && tabId}<RelayChips {source} {tabId} />{/if}
      {/snippet}
    </AgentLinkRow>
  {/each}
</div>
