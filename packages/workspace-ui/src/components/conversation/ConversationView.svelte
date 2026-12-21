<script lang="ts">
  import { provideTurnDiffReader } from "./lib/inline-review-context";
  import TranscriptItem from "./TranscriptItem.svelte";
  import ConversationTurn from "./ConversationTurn.svelte";
  import TranscriptPane from "./TranscriptPane.svelte";
  import SessionOriginDivider from "./SessionOriginDivider.svelte";
  import { sessionExecutionStatus } from "@solus/contracts/session-execution";
  import { sessionOriginOf } from "@solus/contracts/session-starter";
  import PendingHandoffDivider from "./PendingHandoffDivider.svelte";
  import { SearchMessageNavigation } from "./lib/search-message-navigation.svelte";
  import { tick, untrack } from "svelte";
  import { modelLabelFor } from "@solus/contracts/types";
  import { setupActivityLabel } from "@solus/contracts/setup-card";
  import {
    CircleAlert as CircleAlertIcon,
    FileText as FileTextIcon,
  } from "@lucide/svelte";
  import { computeCurrentActivity } from "../../contexts/workspace/session.utils";
  import {
    getWorkspaceContext,
    getSettingsContext,
    connectRequestStore,
    seatsStore,
    agentAuthStore,
  } from "../../contexts";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import PermissionCard from "./PermissionCard.svelte";
  import { visibleQuestions } from "../../contexts/workspace/question-submissions";
  import QuestionCard from "./QuestionCard.svelte";
  import ChildRequestSlot from "./agent-conversation/ChildRequestSlot.svelte";
  import SecretRequestCard from "./SecretRequestCard.svelte";
  import AddMachineCard from "./AddMachineCard.svelte";
  import HostProvidersCard from "./HostProvidersCard.svelte";
  import CloudMachineCard from "./CloudMachineCard.svelte";
  import RateLimitCard from "./RateLimitCard.svelte";
  import ConnectCard from "../connections/ConnectCard.svelte";
  import SeatConnectCard from "../seats/SeatConnectCard.svelte";
  import TurnRefusalCard from "../connections/TurnRefusalCard.svelte";
  import { turnRefusalStore } from "../../contexts/connections/turn-refusal.store.svelte";
  import AgentAuthCard from "../seats/AgentAuthCard.svelte";
  import ComposingLine from "../presence/ComposingLine.svelte";
  import QueuedPromptGroup from "./queued/QueuedPromptGroup.svelte";
  import SuggestionGroup from "./suggestions/SuggestionGroup.svelte";
  import SessionStatusCard from "./SessionStatusCard.svelte";
  import SessionLifecycleLine from "./SessionLifecycleLine.svelte";
  import MissingWorkspaceCard from "./MissingWorkspaceCard.svelte";
  import ContinuationNotice from "./ContinuationNotice.svelte";
  import ContinueHostCard from "./ContinueHostCard.svelte";
  import ProductFeedbackCard from "./ProductFeedbackCard.svelte";
  import SessionCloudRead from "./SessionCloudRead.svelte";

  import type { TaskLinkContext } from "../tasks/link-control/lib/task-link-control";
  import TurnChangesSummary from "./TurnChangesSummary.svelte";
  import type { HistoryFindRequest } from "@solus/contracts/session-history";
  import { searchTargetMatches, type SessionSearchTarget } from "@solus/contracts/session-search";
  import HistoryGap from "./HistoryGap.svelte";
  import { CONVERSATION_BREADCRUMB_OFFSET } from "./lib/find";
  import { newTurnMinHeight } from "./lib/response-scroll";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { hasOpenDialog, observeSessionReading } from "./lib/session-reading";
  import { TranscriptView } from "./lib/transcript-view.svelte";
  import { TurnAnnouncer, turnPhaseFor } from "@solus/client-core/turn-announcement";
  import { questionAnchorScrollTop } from "./lib/question-scroll";
  import {
    runIsLive,
    type GroupedItem,
    type Turn,
  } from "./lib/turns";
  import { TranscriptTurns } from "./lib/transcript-turns.svelte";
  import { personMessage, type UserBurst } from "./lib/user-burst";
  import type { ReplySegment } from "@solus/client-core/reply-pull-requests";
  import { ConversationViewState } from "./lib/conversation-view-state.svelte";
  import { provideConversationVisibility } from "./lib/conversation-visibility";
  import SessionActionRow from "../layout/SessionActionRow.svelte";
  import ConversationLoading from "./ConversationLoading.svelte";
  import SessionContextMenu from "../session/SessionContextMenu.svelte";
  import { sessionReadToggle } from "../session/lib/session-actions";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { changedFileIndex, linkedChange } from "@solus/client-core/linked-change";
  import { setMarkdownImageContext } from "./lib/markdown-image";
  import { setSessionLinkContext } from "./lib/session-link-context";
  import { setHtmlBlockOrigin } from "./lib/html-block-origin";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { readSessionMeta } from "@solus/client-core/session-meta";
  import { showsBackgroundWork } from "@solus/client-core/background-work";
  import { checkoutPlace, runHost, workingPlace } from "../../contexts/workspace/run-location";
  import { readsOnlyFromCloud } from "../../contexts/workspace/machine-references";
  import { measureMount } from "../../lib/mount-timing";
  measureMount("ConversationView");

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  let {
    tabId,
    forceVisible = false,
    surfaceVisible = true,
    bandAbove = true,
    showActions = true,
    keepTranscriptVisible = false,
    onReady,
    viewState = new ConversationViewState(),
  }: {
    tabId: string;
    forceVisible?: boolean;
    surfaceVisible?: boolean;
    bandAbove?: boolean;
    showActions?: boolean;
    keepTranscriptVisible?: boolean;
    onReady?: () => void;
    viewState?: ConversationViewState;
  } = $props();
  const { historyWindow, virtualizer } = untrack(() => viewState);

  const isVisible = $derived(
    surfaceVisible && (forceVisible || tabId === session.activeTabId),
  );
  provideConversationVisibility(() => isVisible);

  const tab = $derived(session.tabs[tabId]);
  const sess = $derived(session.sessionFor(tabId));
  const questions = $derived(sess ? visibleQuestions(sess) : []);
  const question = $derived(questions[0]);
  const execution = $derived(sess ? session.sessions.executionFor(runHost(sess.run), sess.id) : undefined);
  const displayedStatus = $derived(execution ? sessionExecutionStatus(execution) : sess?.status);
  const origin = $derived(sessionOriginOf(sess?.startedBy));
  const isTurnLive = $derived(runIsLive(sess?.status));
  const transcript = new TranscriptTurns(
    () => sess?.messages ?? [],
    () => isTurnLive,
  );
  const detachedHistory = $derived(historyWindow.forSession(sess));
  const detachedTranscript = new TranscriptTurns(() => detachedHistory?.messages ?? [], () => false);
  const recentFirstTurn = $derived(transcript.turns[0]?.id);
  const visibleMessages = $derived(detachedHistory ? detachedHistory.messages.concat(sess?.messages ?? []) : sess?.messages ?? []);
  const readFindHistory = (request: HistoryFindRequest, extension?: Parameters<typeof session.lifecycle.readFindHistory>[2]) =>
    session.lifecycle.readFindHistory(tabId, request, extension);
  const sessionId = $derived(sess?.id);
  const guideApi = $derived(sess ? serverConnections.apiFor(runHost(sess.run)) : undefined);
  const guideReadiness = $derived(sessionId ? serversStore.readinessFor(runHost(sess!.run)).readiness : undefined);
  const guideReader = $derived.by(() => {
    const api = guideApi;
    const id = sessionId;
    const organization = serversStore.activeOrganizationId;
    if (!api || !id || guideReadiness !== "ready") return undefined;
    return (index: number) => {
      const ctx = session.ctxFor(tabId);
      return ctx.session.sessionId === id && organization === serversStore.activeOrganizationId ? api.diff(ctx, { scope: { kind: "turn", index } }) : Promise.resolve(null);
    };
  });
  provideTurnDiffReader(() => guideReader);
  const activeHandoffDivider = $derived(
    sess?.handoffPending
      ? sess.messages.findLast(
          (message) => message.activity?.kind === "agent_switched" && message.activity.provider === sess.run.provider,
        )
      : undefined,
  );
  const activeHandoffTargetModel = $derived.by(() => {
    const provider = sess?.run.provider;
    const modelId = sess?.run.modelConfig.modelId;
    if (!provider || !modelId) return null;
    return modelLabelFor(provider, modelId);
  });
  const changes = $derived(changedFileIndex(checkoutPlace(sess?.run)?.path ?? "", sess?.sessionChangedFiles ?? []));
  setMarkdownImageContext({
    tabId: () => tabId,
    diffFor: (path) => {
      const owner = sess;
      const sourceTabId = tabId;
      const cwd = checkoutPlace(owner?.run)?.path;
      const file = cwd && linkedChange(cwd, path, changes);
      if (!owner || !file) return;
      const host = runHost(owner.run);
      return () => {
        if (session.sessionFor(sourceTabId) !== owner || runHost(owner.run) !== host ||
            checkoutPlace(owner.run)?.path !== cwd || linkedChange(cwd, path, changes) !== file) return;
        session.showDiff(sourceTabId, { kind: "session" }, file);
      };
    },
    cwd: () => checkoutPlace(sess?.run)?.path,
    serverId: () => runHost(sess?.run),
    ctx: () => (sess ? session.ctxFor(tabId) : undefined),
    api: () => (sess ? serverConnections.apiFor(runHost(sess.run)) : undefined),
  });
  setSessionLinkContext(() => runHost(sess?.run));
  const conversationTaskId = $derived(
    sess
      ? (session.issuesStore.taskForSession(sess.id)?.id ??
        session.issuesStore.taskForSession(sess.agentSessionId)?.id ??
        null)
      : null,
  );
  const linkContext: TaskLinkContext = $derived({
    serverId: runHost(sess?.run),
    conversationTaskId,
  });
  setHtmlBlockOrigin(() => ({ tabId, linkContext, sideRoom: view.size.wideRoom, onFocusedFrameResized: () => view.follower?.release() }));
  const sessionHostId = $derived(runHost(sess?.run));
  const hostState = $derived(sessionHostId ? serversStore.readinessFor(sessionHostId) : null);
  const isHostAway = $derived(!!hostState?.away);
  const hasNoMachine = $derived(!!sess && session.cloudTranscripts.hasNoMachine(sess));
  const cloudRead = $derived(sess ? session.cloudTranscripts.stateFor(sess, serverConnections.resolveId(runHost(sess.run)), isHostAway) : null);
  $effect(() => {
    if (cloudRead?.shouldRead && isVisible) untrack(() => void session.cloudTranscripts.open(tabId));
  });
  const reservesBandRoom = $derived(
    bandAbove && (isVisible || keepTranscriptVisible) && !forceVisible,
  );
  const topInset = $derived(reservesBandRoom ? CONVERSATION_BREADCRUMB_OFFSET : 0);
  let stripMenu = $state<{ tabId: string; x: number; y: number } | null>(null);

  async function jumpToHistory(target: SessionSearchTarget, wanted: () => boolean) {
    const current = sess;
    if (!current || !wanted()) return "stale";
    view.follower?.release();
    const result = await historyWindow.jump(current, target, readFindHistory, () => sess === current && wanted());
    if (result === "loaded") view.older.error = "";
    await tick();
    return result;
  }
  async function openEarlierMatch(target: SessionSearchTarget, isWanted: () => boolean): Promise<string | null> {
    const loaded = visibleMessages.find((row) => searchTargetMatches(target, row));
    if (loaded) return loaded.id;
    if (await jumpToHistory(target, isWanted) !== "loaded") return null;
    const anchorId = historyWindow.forSession(sess)?.anchorId;
    return (visibleMessages.find((row) => row.id === anchorId)
      ?? visibleMessages.find((row) => searchTargetMatches(target, row)))?.id ?? null;
  }
  async function loadAllOlder() {
    if (sess?.historyTruncated) await session.lifecycle.expandHistory(tabId, { full: true });
  }
  async function findEarlier(text: string, isWanted: () => boolean) {
    if (!sess?.historyTruncated || text.length > 1024) return [];
    const result = await readFindHistory({ kind: "search", text });
    if (result?.page.findHits) return result.page.findHits;
    if (result && isWanted()) await loadAllOlder();
    return [];
  }

  const waitingForHistory = $derived(!!sess?.loadingHistory && sess.messages.length === 0);
  const view: TranscriptView = new TranscriptView({
    viewState: untrack(() => viewState),
    conversationId: () => sess?.id,
    transcripts: () => detachedHistory ? [detachedTranscript, transcript] : [transcript],
    messages: () => sess?.messages ?? [],
    visibleMessages: () => visibleMessages,
    isVisible: () => isVisible,
    isWaitingForHistory: () => waitingForHistory,
    hasOlder: () => !detachedHistory && !!sess?.agentSessionId && !!sess.historyTruncated && sess.historyCursor != null,
    loadOlder: (turnLimit) => session.lifecycle.expandHistory(tabId, { turnLimit }),
    loadAllOlder,
    openingPrompt: () => {
      if (!settings.openAtLastMessage || detachedHistory) return null;
      const turn = transcript.turns.at(-1);
      return turn && personMessage(turn) ? { key: turn.id, offset: -topInset } : null;
    },
    openingSearch: () => searchNavigation.opening,
    pendingRowData: () => sess && settings.showDiffSummaryAfterTurn && !(sess.id in session.lifecycle.turnSnapshots)
      ? session.lifecycle.pendingTurnSnapshots(sess.id) : undefined,
    findEarlier,
    openEarlierMatch,
    loadTurn: (turn) => void session.toolHistory.load(turn.tools),
    returnFocus: () => requestInputFocus({ tabId }),
  });
  const { arrival } = view;
  const showsCloudPane = $derived(
    !!sess && sess.messages.length === 0 && (isHostAway || !!cloudRead?.view),
  );
  const readState = $derived(
    isVisible && sess && !sess.loadingHistory && !arrival.pending && !arrival.jumpingToEnd && !isHostAway && !showsCloudPane
      ? sessionListStore.stateFor(sess.id)?.readState : null,
  );
  const visibleTurn = $derived(readState?.unread === "finished" ? readState.turnId : null);
  $effect(() => {
    const turnId = visibleTurn;
    const target = sessionId;
    const host = sessionHostId;
    if (!turnId || !target || !host || !sess?.messages.length || hostState?.readiness !== "ready" || !session.canReadConversation(tabId)) return;
    const { scroll, column } = view;
    if (!scroll || !column || arrival.isAwayFromEnd || detachedHistory || view.find.isOpen) return;
    return observeSessionReading(scroll, column, visible => {
      void sessionListStore.reportReadAction(host, target, { kind: visible ? "visible" : "hidden", turnId }).catch(() => {});
    });
  });

  const readToggle = $derived(isVisible && !detachedHistory && !showsCloudPane ? sessionReadToggle(session, tabId) : null);
  useKeybinding("conversation.toggle-read", () => readToggle?.run(), {
    enabled: () => !!readToggle && !!view.scroll && !hasOpenDialog(view.scroll.ownerDocument),
  });

  function dismissError() {
    if (readState?.unread !== "failed" || !readState.turnId || !sessionId || !sessionHostId) return;
    void sessionListStore.reportReadAction(sessionHostId, sessionId, { kind: "dismiss", turnId: readState.turnId })
      .catch(() => toasts.error("Couldn't dismiss the error"));
    requestInputFocus({ tabId });
  }

  let hasSettled = $state(false);
  const hidesTranscript = $derived(
    waitingForHistory || (arrival.pending && !(hasSettled && keepTranscriptVisible)),
  );
  $effect(() => {
    if (!isVisible || !tab || !sess) return;
    const settled = !waitingForHistory && !arrival.pending;
    if (settled) hasSettled = true;
    if (showsCloudPane || settled) untrack(() => onReady?.());
  });
  const searchNavigation = new SearchMessageNavigation({
    hostId: () => sessionHostId ?? null, sessionId: () => sess?.id ?? "",
    ready: () => isVisible && !!sess && !sess.loadingHistory && !!view.scroll,
    messages: () => visibleMessages, hasOlder: () => sess?.historyTruncated ?? false,
    jump: (target) => jumpToHistory(target, () => isVisible),
    loadOlder: () => session.lifecycle.expandHistory(tabId),
    stillWanted: () => isVisible,
    reveal: async (messageId, word) => {
      await tick(); view.follower?.release(); await view.find.openAt(messageId, word);
      viewState.position = virtualizer.position();
    },
    unavailable: (error) => toasts.error("Could not open the matching message", {
      description: error instanceof Error ? error.message : "The message is no longer available",
    }),
  });
  view.openWhenReady();

  const childAsks = $derived(isVisible ? transcript.requests : untrack(() => transcript.requests));
  const childRequestCount = $derived(childAsks.length);

  let previousQuestionCount = 0;
  let hasMountedScrollTrigger = false;
  $effect(() => {
    if (!isVisible) return;
    void sess?.messages.length;
    void sess?.permissionQueue.length;
    void sess?.outboundPrompts?.length;
    void childRequestCount;
    const questionCount = questions.length;
    const questionMounted = previousQuestionCount === 0 && questionCount > 0;
    previousQuestionCount = questionCount;
    if (!hasMountedScrollTrigger) {
      hasMountedScrollTrigger = true;
      if (!questionMounted) return;
    }
    const follower = view.follower;
    if (!follower?.isFollowing) return;
    if (!questionMounted) {
      requestAnimationFrame(() => view.holdPlace());
      return;
    }
    follower.release();
    requestAnimationFrame(() => {
      const el = view.scroll;
      const card = el?.querySelector<HTMLElement>(
        '[data-testid="question-card"]',
      );
      if (view.follower !== follower) return;
      if (!el || !card || !isVisible) {
        follower.jump();
        return;
      }
      const scrollRect = el.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      el.scrollTop = questionAnchorScrollTop(
        el.scrollTop,
        cardRect.top - scrollRect.top,
        el.clientHeight,
      );
      if (el.scrollHeight - el.clientHeight - el.scrollTop < 1) follower.jump();
    });
  });


  function loadHistoryGap(direction: "older" | "newer") {
    const current = sess;
    if (!current) return;
    void historyWindow.loadGap(current, direction, readFindHistory, () => sess === current);
  }

  const turnAnnouncer = new TurnAnnouncer();
  let turnAnnouncement = $state("");
  $effect(() => {
    const phase = sess && displayedStatus ? turnPhaseFor(displayedStatus, execution?.awaitingApproval ?? (sess.permissionQueue.length > 0)) : null;
    turnAnnouncer.observe(tabId, phase);
    turnAnnouncement = turnAnnouncer.text;
  });

  const isAwaitingPlan = $derived(displayedStatus === "awaiting_plan");
  const isAwaitingInput = $derived(displayedStatus === "awaiting_input");
  const currentActivity = $derived(sess ? computeCurrentActivity(sess) : "");
  const activityLabel = $derived(
    isAwaitingPlan ? "Awaiting plan approval" : currentActivity || undefined,
  );
  const setupLabel = $derived(setupActivityLabel(sess?.statusCard) ?? undefined);
  const showActivityStrip = $derived(!!sess && isAwaitingPlan);
  const hasSessionActionSpace = $derived(!!tab && showActions && !isHostAway);
  const showSessionActions = $derived(
    hasSessionActionSpace && !!sess?.agentSessionId && !readsOnlyFromCloud(sess),
  );
  let activityReservedWidth = $state(0);

  async function stopBackgroundWork(): Promise<void> {
    try {
      const stopped = await session
        .apiFor(tabId)
        .stopBackgroundTasks(session.ctxFor(tabId).session.sessionId);
      if (!stopped) toasts.error("The background task could not be stopped");
    } catch {
      toasts.error("The background task could not be stopped");
    }
    requestInputFocus({ tabId });
  }

  function handleRetry() {
    session.dispatch.retryLastMessage(tabId);
  }

  const turnSnapshots = $derived(
    sess ? (session.lifecycle.turnSnapshots[sess.id] ?? []) : [],
  );
  $effect(() => {
    if (!settings.showDiffSummaryAfterTurn || !sess?.agentSessionId) return;
    if (sess.id in session.lifecycle.turnSnapshots || session.lifecycle.pendingTurnSnapshots(sess.id)) return;
    const sessionId = sess.id;
    untrack(() => void session.lifecycle.refreshTurnSnapshots(sessionId));
  });

  useKeybinding(
    "conversation.open-files",
    () => {
      window.dispatchEvent(
        new CustomEvent("solus:review-changed-files", {
          detail: { tabId },
        }),
      );
    },
    { enabled: () => tabId === session.focusedChatTabId },
  );

  useKeybinding(
    "conversation.open-artifacts",
    () => {
      if (sess?.id) session.openArtifacts(sess.id);
    },
    { enabled: () => tabId === session.focusedChatTabId && !!sess?.id },
  );

  function stopRun() {
    session.controls.interruptTabSession(tabId);
    void session.apiFor(tabId).stopSession(session.ctxFor(tabId).session.sessionId);
    requestInputFocus();
  }

  useKeybinding(
    "conversation.interrupt",
    stopRun,
    {
      enabled: () =>
        tabId === session.focusedChatTabId &&
        (sess?.status === "running" || sess?.status === "connecting") &&
        canDriveSession(runHost(sess.run), sess.id),
    },
  );

  let firstMessageId = $state<string | null>(null);
  let attentionCardsHeight = $state(0);
  let floatingCardsHeight = $state(0);
  const reservedTurn = $derived.by(() => {
    const turnId = firstMessageId ? view.turnIdOf(firstMessageId) : undefined;
    if (!turnId || turnId !== view.turns.at(-1)?.id) return undefined;
    return { key: turnId, minHeight: newTurnMinHeight(view.size.height, topInset + attentionCardsHeight) };
  });
  $effect(() => {
    const handler = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      const detail: { tabId?: string; sent?: { firstMessageId?: string } } = e.detail;
      if (detail?.tabId && detail.tabId !== tabId) return;
      if (!isVisible) return;
      if (detail.sent?.firstMessageId) firstMessageId = detail.sent.firstMessageId;
      if (detail.sent) view.follower?.glideAfterPaint();
      else requestAnimationFrame(() => view.follower?.jump());
    };
    window.addEventListener("solus:scroll-conversation-bottom", handler);
    return () =>
      window.removeEventListener("solus:scroll-conversation-bottom", handler);
  });

  async function navigateToSourceSession(sourceSessionId: string) {
    const matchingTabId = session.tabIdForHostSession(
      sourceSessionId,
      runHost(sess?.run),
    );
    if (matchingTabId) {
      session.selectTab(matchingTabId);
      return;
    }
    if (!sess) return;
    const meta = await readSessionMeta(runHost(sess.run), sourceSessionId);
    if (meta) {
      await session.opening.resumeSession(meta);
    }
  }
</script>

<div class="sr-only" role="status" aria-live="polite">{turnAnnouncement}</div>


{#if tab && showsCloudPane}
  {#if cloudRead?.view}<SessionCloudRead {tabId} view={cloudRead.view} placement="pane" awayHostId={isHostAway && !hasNoMachine ? sessionHostId : null} />{:else if waitingForHistory}<ConversationLoading />{:else}<div class="h-full"></div>{/if}
{:else if tab && sess}
  <div
    class="flex h-full min-h-0 flex-col [anchor-name:--solus-conversation] [anchor-scope:--solus-conversation]"
    data-slot="conversation"
    aria-busy={waitingForHistory || arrival.pending}
  >
    {#snippet transcriptItem(item: GroupedItem, skipMotion: boolean, burst?: UserBurst, replySegments?: ReplySegment[])}
      <TranscriptItem {item} {skipMotion} {burst} {replySegments} {tabId} {linkContext}
        {activeHandoffDivider} {activeHandoffTargetModel}
        navigateToSourceSession={navigateToSourceSession} />
    {/snippet}

    <TranscriptPane
      {view}
      transcriptId={tabId}
      conversationTabId={tabId}
      findLabel="Find in conversation"
      hasFocus={tabId === session.focusedChatTabId}
      isHidden={hidesTranscript}
      {topInset}
      bottomInset="calc(var(--solus-composer-inset, 0px) + {floatingCardsHeight}px)"
      {reservedTurn}
    >
      {#snippet header()}
        {#if detachedHistory?.older}
          <HistoryGap older loading={historyWindow.loading === "older"} busy={!!historyWindow.loading}
            error={historyWindow.error?.direction === "older" ? historyWindow.error.message : undefined}
            load={() => loadHistoryGap("older")} />
        {/if}
        {#if origin && !view.options.hasOlder() && !detachedHistory?.older}
          <SessionOriginDivider {origin} />
        {/if}
      {/snippet}

      {#snippet children(turn: Turn, turnIdx: number, burst: UserBurst)}
        {#if detachedHistory?.newer && turn.id === recentFirstTurn}
          <HistoryGap loading={historyWindow.loading === "newer"} busy={!!historyWindow.loading}
            error={historyWindow.error?.direction === "newer" ? historyWindow.error.message : undefined}
            load={() => loadHistoryGap("newer")} />
        {/if}
        <ConversationTurn {turn} {burst} {tabId} index={turnIdx} total={view.turns.length}
          nextStartedAt={view.turns[turnIdx + 1]?.startedAt ?? null}
          expanded={view.isExpanded(turn, turnIdx)}
          {isAwaitingInput} {activityLabel} {setupLabel} turnStart={sess.currentTurnStart}
          providerStartup={turnIdx === view.turns.length - 1 && turn.live ? sess.providerStartup : undefined}
          hasBackgroundWork={showsBackgroundWork(sess.status, !!sess.backgroundWorkRunning)}
          onStopBackgroundWork={stopBackgroundWork}
          attempt={sess.retryAttempt ?? 1} history={session.toolHistory}
          onToggle={(expanded) => view.setExpanded(turn, !expanded)} onRetry={handleRetry}
          serverId={runHost(sess.run)} {transcriptItem}
          settledSetupCard={turnIdx === view.turns.length - 1 && sess.statusCard?.status === "done" ? sess.statusCard : undefined} />
        {#if settings.showDiffSummaryAfterTurn}
          <TurnChangesSummary {tabId} sessionId={sess.id} turns={view.turns} {turnIdx} {turnSnapshots} />
        {/if}
      {/snippet}

      {#snippet footer()}
        <PendingHandoffDivider session={sess} />
        {#if cloudRead?.view && !(cloudRead.view.kind === "ready" && (isHostAway || hasNoMachine))}<SessionCloudRead {tabId} view={cloudRead.view} placement="notice" />{/if}

        <div class="relative z-[7]" bind:clientHeight={attentionCardsHeight}>
        {#if !isHostAway}
        <SessionStatusCard {sess} {tabId} onCancel={stopRun} />
        <ContinuationNotice {sess} {tabId} />
        {#if sess.agentSessionId || sess.handoffPending}
          <MissingWorkspaceCard sessionId={sess.id} serverId={runHost(sess.run)}
            cwd={workingPlace(sess.run)?.path ?? ""} status={sess.status} visible={isVisible} />
        {/if}

        {#if sess.permissionQueue.length > 0}
          <PermissionCard
            tabId={tab.id}
            permission={sess.permissionQueue[0]}
            queueLength={sess.permissionQueue.length}
          />
        {/if}

        {#if question}
          {#key question.questionId}
            {#if question.kind === "secret"}
              <SecretRequestCard tabId={tab.id} request={question} />
            {:else if question.kind === "host-link"}
              <AddMachineCard tabId={tab.id} request={question} />
            {:else if question.kind === "host-providers" && question.hostProviders}
              <HostProvidersCard tabId={tab.id} request={question} ask={question.hostProviders} />
            {:else if question.kind === "continue-host" && question.continueHost}
              <ContinueHostCard tabId={tab.id} request={question} ask={question.continueHost} />
            {:else if question.kind === "product-feedback" && question.productFeedback}
              <ProductFeedbackCard tabId={tab.id} request={question} ask={question.productFeedback} />
            {:else if question.kind === "cloud-machine" && question.cloudMachine}
              <CloudMachineCard tabId={tab.id} request={question} ask={question.cloudMachine} />
            {:else}
              <QuestionCard tabId={tab.id} request={question} provider={sess.run.provider} />
            {/if}
          {/key}
        {:else if sess.permissionQueue.length === 0}
          <ChildRequestSlot tabId={tab.id} requests={childAsks} />
        {/if}

        {/if}
        </div>
        <SessionLifecycleLine tabId={tab.id} />
        <QueuedPromptGroup tabId={tab.id} />
        <SuggestionGroup tabId={tab.id} />
        <ComposingLine serverId={runHost(sess.run)} sessionId={sess.id} />

        {#if readState?.unread === "failed" && !detachedHistory}
          <div class="flex min-w-0 items-center gap-1.5 pt-2 pb-1 text-transcript-meta text-(--solus-text-tertiary)">
            <CircleAlertIcon class="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
            <span class="min-w-0 truncate">This turn failed</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              class="shrink-0 cursor-pointer rounded-sm font-medium text-(--solus-text-secondary) underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onclick={dismissError}
            >Dismiss</button>
          </div>
        {/if}
        {#if hasSessionActionSpace}
          <div class="min-h-10"></div>
        {/if}
      {/snippet}

      {#snippet overlay()}
        {#if showSessionActions}
          <div class={floatingCardsHeight > 0 ? "hidden" : "contents"}>
            <SessionActionRow
              {tabId}
              isAwayFromEnd={arrival.isAwayFromEnd}
              onJumpToEnd={() => view.jumpToEnd()}
              leftReservedWidth={showActivityStrip ? activityReservedWidth : 0}
            />
          </div>
        {/if}

        <div
          class="floating-cards pointer-events-none absolute inset-x-4 bottom-0 z-[8]"
          style="transform:translateY(calc(-1 * var(--solus-composer-height, 0px)))"
        >
          <div class="pointer-events-auto mx-auto max-w-(--solus-reading-max)" bind:clientHeight={floatingCardsHeight}>
            {#if !isHostAway}
              {#if sess.status === "rate_limited"}
                <RateLimitCard tabId={tab.id} />
              {/if}
              {#if connectRequestStore.visibleFor(runHost(sess.run), sess.id)}
                <ConnectCard tabId={tab.id} />
              {/if}
              {#if turnRefusalStore.visibleFor(runHost(sess.run), sess.id)}
                <TurnRefusalCard tabId={tab.id} />
              {/if}
              {#if seatsStore.visibleFor(runHost(sess.run), sess.id)}
                <SeatConnectCard />
              {/if}
              {#if agentAuthStore.visibleFor(runHost(sess.run), sess.id)}
                <AgentAuthCard />
              {/if}
            {/if}
          </div>
        </div>

        <div
          class="transcript-fade pointer-events-none absolute inset-x-0 bottom-0 z-5 h-5"
          style="transform:translateY(calc(-1 * var(--solus-composer-height, 0px)))"
        ></div>

        {#if showActivityStrip}
          <div
            class="activity-strip activity-strip-editor flex items-end gap-1.5 absolute bottom-[3px] pointer-events-none"
            style="height:2rem;z-index:7"
          >
            <div
              bind:clientWidth={activityReservedWidth}
              class="flex items-center gap-1.5 pl-4 pr-2 text-xs pointer-events-auto"
            >
              {#if isAwaitingPlan}
                <span class="flex items-center gap-1.5">
                  <FileTextIcon
                    size={11}
                    weight="bold"
                    style="color:var(--solus-status-running)"
                  />
                  <span class="text-(--solus-text-tertiary)"
                    >Waiting for plan approval</span
                  >
                </span>
              {/if}
            </div>
          </div>
        {/if}
      {/snippet}
    </TranscriptPane>
  </div>
{/if}

{#if stripMenu}
  <SessionContextMenu
    x={stripMenu.x}
    y={stripMenu.y}
    tabId={stripMenu.tabId}
    onClose={() => (stripMenu = null)}
  />
{/if}

<style>
  .activity-strip-editor {
    left: 50%;
    width: min(calc(100% - 2rem), var(--solus-reading-max));
    transform: translate(-50%, calc(-1 * var(--solus-composer-height, 0px)));
  }

  .activity-strip,
  .floating-cards,
  .transcript-fade {
    transition: transform var(--solus-composer-fold-duration, 0ms)
      var(--solus-composer-fold-easing, linear);
  }
  @media (prefers-reduced-motion: reduce) {
    .activity-strip,
    .floating-cards,
    .transcript-fade {
      transition: none;
    }
  }

  .transcript-fade {
    background: linear-gradient(
      to top,
      var(--solus-container-bg),
      transparent
    );
  }

</style>
