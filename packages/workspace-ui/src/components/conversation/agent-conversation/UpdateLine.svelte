<script lang="ts">
  import type { UpdateLine } from "@solus/contracts/session-exchange";
  import { sessionReferenceHref } from "@solus/contracts/session-link";
  import { runtime } from "../../../contexts";
  import MarkdownLink from "../MarkdownLink.svelte";
  import MessageHoverRail from "../MessageHoverRail.svelte";
  import { agentConversationMeta } from "./agent-conversation-meta.store.svelte";

  /**
   * What a session this conversation started did, when its turn ends: the
   * session chip, then the rest of the sentence, which the session wrote for
   * the person: "Mobile finished the offline queue." It costs no turn of this
   * conversation's model (docs/plans/meta-thread.md). The chip opens the
   * session. It reads, moves in, and shows its time as a reply does.
   */
  interface Props {
    line: UpdateLine;
    /** The id of the row: the message rail jumps to it. */
    messageId: string;
    timestamp: number;
    skipMotion?: boolean;
  }
  let { line, messageId, timestamp, skipMotion = false }: Props = $props();

  // The session's name as it reads now, when its agent card has loaded it.
  const meta = $derived(agentConversationMeta.metaFor(line.sessionId));
  const title = $derived(meta?.customTitle || meta?.slug || line.title);
</script>

<div
  class="py-0.5 relative cv-rail-host {skipMotion ? '' : 'animate-msg-in-side'}"
  data-testid="update-line"
  data-nav-msg-id={messageId}
>
  {#if !runtime.isTouchDevice}
    <MessageHoverRail {timestamp} text={`${title} ${line.text}`} />
  {/if}
  <div class="cv-msg-body min-w-0">
    <div class="prose prose-transcript-main response-markdown min-w-0">
      <p>
        <MarkdownLink href={sessionReferenceHref({ sessionId: line.sessionId, provider: line.provider, title, cwd: "", ...(line.serverId && { serverId: line.serverId }) })}>{title}</MarkdownLink>
        {line.text}
      </p>
    </div>
  </div>
</div>
