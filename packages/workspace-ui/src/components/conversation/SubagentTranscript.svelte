<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { ArrowDown as ArrowDownIcon } from "@lucide/svelte";
  import type { Message } from "@solus/contracts/types";
  import type { ReplySegment } from "@solus/client-core/reply-pull-requests";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../contexts";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import { comboHint } from "../../lib/keybindings/manifest";
  import SessionActionButton from "../layout/SessionActionButton.svelte";
  import type { TaskLinkContext } from "../tasks/link-control/lib/task-link-control";
  import ConversationTurn from "./ConversationTurn.svelte";
  import TranscriptItem from "./TranscriptItem.svelte";
  import TranscriptPane from "./TranscriptPane.svelte";
  import { ConversationViewState, conversationViewStates } from "./lib/conversation-view-state.svelte";
  import { setHtmlBlockOrigin } from "./lib/html-block-origin";
  import { setMarkdownImageContext } from "./lib/markdown-image";
  import { setSessionLinkContext } from "./lib/session-link-context";
  import { provideSubagentOwner } from "./lib/subagent-owner";
  import { TranscriptTurns } from "./lib/transcript-turns.svelte";
  import { TranscriptView } from "./lib/transcript-view.svelte";
  import type { GroupedItem, Turn } from "./lib/turns";
  import type { UserBurst } from "./lib/user-burst";

  interface Props {
    messages: Message[];
    running: boolean;
    activityLabel?: string;
    callId: string;
    sessionId: string;
    serverId?: string;
    projectPath?: string;
    paneId?: PaneId;
    waitingForHistory?: boolean;
    hasOlder?: boolean;
    loadOlder: () => Promise<void>;
    loadAllOlder: () => Promise<void>;
    header?: Snippet;
    findLabel?: string;
  }
  let {
    messages, running, activityLabel, callId, sessionId, serverId, projectPath, paneId,
    waitingForHistory = false, hasOlder = false, loadOlder, loadAllOlder, header, findLabel = "Find in sub-agent",
  }: Props = $props();

  const session = getWorkspaceContext();
  const tabId = $derived(session.tabIdForHostSession(sessionId, serverId) ?? "");
  const linkContext: TaskLinkContext = $derived({ serverId, conversationTaskId: null });
  const transcript = new TranscriptTurns(() => messages, () => running);
  const view = new TranscriptView({
    viewState: untrack(() => tabId
      ? conversationViewStates(session).forTab(tabId).forSubagent(callId)
      : new ConversationViewState()),
    conversationId: () => callId,
    transcripts: () => [transcript],
    messages: () => messages,
    visibleMessages: () => messages,
    isVisible: () => true,
    isWaitingForHistory: () => waitingForHistory,
    hasOlder: () => hasOlder,
    loadOlder: () => loadOlder(),
    loadAllOlder: () => loadAllOlder(),
    returnFocus: () => view.scroll?.focus({ preventScroll: true }),
  });
  view.openWhenReady();

  provideSubagentOwner(() => ({ sessionId, serverId }));
  setMarkdownImageContext({
    cwd: () => projectPath,
    serverId: () => serverId,
    ctx: () => (tabId ? session.ctxFor(tabId) : undefined),
    api: () => (serverId ? serverConnections.apiFor(serverId) : undefined),
  });
  setSessionLinkContext(() => serverId);
  setHtmlBlockOrigin(() => ({ tabId, linkContext, sideRoom: view.size.wideRoom, onFocusedFrameResized: () => view.follower?.release() }));

  export function openFind(): void {
    void view.openFind();
  }

  async function navigateToSourceSession(sourceSessionId: string) {
    if (!serverId || !(await session.revealSession(sourceSessionId, serverId).catch(() => null))) session.notifySessionUnavailable();
  }
</script>

{#snippet transcriptItem(item: GroupedItem, skipMotion: boolean, burst?: UserBurst, replySegments?: ReplySegment[])}
  <TranscriptItem {item} {skipMotion} {burst} {replySegments} {tabId} {linkContext}
    activeHandoffTargetModel={null} {navigateToSourceSession} />
{/snippet}

<TranscriptPane
  {view}
  transcriptId={`subagent:${sessionId}`}
  {findLabel}
  hasFocus={!!paneId && session.router.focusedPaneId === paneId}
  takesFocus
  bottomInset="2.5rem"
  {header}
>
  {#snippet children(turn: Turn, index: number, burst: UserBurst)}
    <ConversationTurn {turn} {burst} {tabId} {index} total={view.turns.length}
      nextStartedAt={view.turns[index + 1]?.startedAt ?? null}
      expanded={view.isExpanded(turn, index)}
      isAwaitingInput={false} {activityLabel} turnStart={null} attempt={1}
      history={session.toolHistory} onToggle={(expanded) => view.setExpanded(turn, !expanded)}
      {serverId} {transcriptItem} />
  {/snippet}

  {#snippet overlay()}
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-5 h-5 bg-linear-to-t from-(--solus-container-bg) to-transparent"></div>
    {#if view.arrival.isAwayFromEnd}
      <div class="absolute bottom-2 left-1/2 z-[6] -translate-x-1/2">
        <SessionActionButton
          action={{
            id: "end",
            label: "Jump to end",
            icon: ArrowDownIcon,
            shortcut: comboHint("conversation.scroll-bottom"),
            run: () => void view.jumpToEnd(),
          }}
        />
      </div>
    {/if}
  {/snippet}
</TranscriptPane>
