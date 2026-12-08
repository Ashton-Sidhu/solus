<script lang="ts">
  import { shouldReadOlderHistory } from "./lib/history-prefetch";
  import { provideTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { createArtifactRevisionIndexer } from "./lib/artifact-revisions";
  import { provideTurnDiffReader } from "./lib/inline-review-context";
  import { provideArtifactRevisions } from "./lib/artifact-revisions-context";
  import TranscriptItem from "./TranscriptItem.svelte";
  import ConversationTurn from "./ConversationTurn.svelte";
  import VirtualTranscript from "./VirtualTranscript.svelte";
  import SessionOriginDivider from "./SessionOriginDivider.svelte";
  import { sessionExecutionStatus } from "@solus/contracts/session-execution";
  import { hostStarterOf } from "@solus/contracts/session-starter";
  import PendingHandoffDivider from "./PendingHandoffDivider.svelte";
  import { revealTranscriptMatch } from "./lib/transcript-navigation";
  import { SearchMessageNavigation } from "./lib/search-message-navigation.svelte";
  import { Skeleton } from "../ui/skeleton";
  import { tick, untrack } from "svelte";
  import { modelLabelFor } from "@solus/contracts/types";
  import { setupActivityLabel } from "@solus/contracts/setup-card";
  import {
    FileText as FileTextIcon,
  } from "@lucide/svelte";
  import { computeCurrentActivity } from "../../contexts/workspace/session.utils";
  import {
    getWorkspaceContext,
    getSettingsContext,
    getClientShellContext,
    runtime,
    connectRequestStore,
    seatsStore,
    agentAuthStore,
  } from "../../contexts";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { getOuterScrollbarContext } from "../layout/lib/outer-scrollbar.context";
  import PermissionCard from "./PermissionCard.svelte";
  import QuestionCard from "./QuestionCard.svelte";
  import ChildRequestSlot from "./agent-conversation/ChildRequestSlot.svelte";
  import { childRequests } from "./agent-conversation/lib/agent-conversation";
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
  import SessionCloudRead from "./SessionCloudRead.svelte";

  import type { TaskLinkContext } from "../tasks/link-control/lib/task-link-control";
  import TurnChangesSummary from "./TurnChangesSummary.svelte";
  import ConversationMinimap from "./ConversationMinimap.svelte";
  import type { HistoryFindRequest } from "@solus/contracts/session-history";
  import { searchTargetMatches, type SessionSearchTarget } from "@solus/contracts/session-search";
  import HistoryGap from "./HistoryGap.svelte";
  import { FindBar } from "../ui/find-bar";
  import { createNavItemBuilder } from "./lib/minimap";
  import {
    CONVERSATION_BREADCRUMB_OFFSET,
    conversationFindTopInset,
  } from "./lib/find";
  import { createEndFollow, newTurnMinHeight, scrollConversationTo } from "./lib/response-scroll";
  import { TurnAnnouncer, turnPhaseFor } from "@solus/client-core/turn-announcement";
  import { answeredQuestionRoom, questionAnchorScrollTop } from "./lib/question-scroll";
  import { ConversationFind } from "./lib/conversation-find.svelte";
  import {
    hasVisibleTurnBody,
    runIsLive,
    type GroupedItem,
    type Turn,
  } from "./lib/turns";
  import { TranscriptTurns } from "./lib/transcript-turns.svelte";
  import type { UserBurst } from "./lib/user-burst";
  import type { ReplySegment } from "@solus/client-core/reply-pull-requests";
  import { ConversationViewState } from "./lib/conversation-view-state.svelte";
  import { provideConversationVisibility } from "./lib/conversation-visibility";
  import SessionActionRow from "../layout/SessionActionRow.svelte";
  import ConversationLoading from "./ConversationLoading.svelte";
  import { ConversationArrival } from "./lib/conversation-arrival.svelte";
  import SessionContextMenu from "../session/SessionContextMenu.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { setMarkdownImageContext } from "./lib/markdown-image";
  import { setSessionLinkContext } from "./lib/session-link-context";
  import { setHtmlBlockOrigin, wideRenderRoom } from "./lib/html-block-origin";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { readSessionMeta } from "@solus/client-core/session-meta";
  import { showsBackgroundWork } from "@solus/client-core/background-work";
  import { checkoutPlace, runHost, workingPlace } from "../../contexts/workspace/run-location";
  import { measureMount } from "../../lib/mount-timing";
  import { afterPaint } from "../../lib/after-paint";
  measureMount("ConversationView");

  const session = getWorkspaceContext();
  const outerScrollbar = getOuterScrollbarContext();
  const settings = getSettingsContext();
  const shell = getClientShellContext();
  let {
    tabId,
    forceVisible = false,
    surfaceVisible = true,
    bandAbove = true,
    showActions = true,
    keepTranscriptVisible = false,
    onReady,
    viewState = new ConversationViewState(),
    paneId,
  }: {
    tabId: string;
    forceVisible?: boolean;
    surfaceVisible?: boolean;
    bandAbove?: boolean;
    showActions?: boolean;
    keepTranscriptVisible?: boolean;
    onReady?: () => void;
    viewState?: ConversationViewState;
    paneId?: string;
  } = $props();
  const { disclosure, historyWindow, turnExpansion, virtualizer } = untrack(() => viewState);
  provideTranscriptDisclosure(disclosure);

  const isVisible = $derived(
    surfaceVisible && (forceVisible || tabId === session.activeTabId),
  );
  provideConversationVisibility(() => isVisible);

  const tab = $derived(session.tabs[tabId]);
  const sess = $derived(session.sessionFor(tabId));
  const execution = $derived(sess ? session.sessions.executionFor(runHost(sess.run), sess.id) : undefined);
  const displayedStatus = $derived(execution ? sessionExecutionStatus(execution) : sess?.status);
  const hostStarter = $derived(hostStarterOf(sess?.startedBy));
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
  const indexArtifactRevisions = createArtifactRevisionIndexer();
  const artifactRevisions = $derived(
    indexArtifactRevisions(detachedTranscript.segments.concat(transcript.segments).flatMap((segment) => segment.artifacts)),
  );
  provideArtifactRevisions(() => artifactRevisions);
  const guideSessionId = $derived(sess?.id);
  const guideApi = $derived(sess ? serverConnections.apiFor(runHost(sess.run)) : undefined);
  const guideReadiness = $derived(guideSessionId ? serversStore.readinessFor(runHost(sess!.run)).readiness : undefined);
  const guideReader = $derived.by(() => {
    const api = guideApi;
    const id = guideSessionId;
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
  setMarkdownImageContext({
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
  setHtmlBlockOrigin(() => ({ tabId, linkContext, sideRoom: wideRoom }));
  const sessionHostId = $derived(runHost(sess?.run));
  const hostState = $derived(sessionHostId ? serversStore.readinessFor(sessionHostId) : null);
  const isHostAway = $derived(!!hostState?.away);
  const cloudRead = $derived(sess ? session.cloudTranscripts.stateFor(sess, serverConnections.resolveId(runHost(sess.run)), isHostAway) : null);
  $effect(() => {
    if (cloudRead?.shouldRead && isVisible) untrack(() => void session.cloudTranscripts.open(tabId));
  });
  const reservesBandRoom = $derived(
    bandAbove && (isVisible || keepTranscriptVisible) && !forceVisible,
  );
  const CRUMB_OFFSET = CONVERSATION_BREADCRUMB_OFFSET;
  let stripMenu = $state<{ tabId: string; x: number; y: number } | null>(null);

  let scrollEl: HTMLDivElement | null = $state(null);
  let messagesEl: HTMLDivElement | null = $state(null);
  let readingColumnEl: HTMLDivElement | null = $state(null);
  let transcriptWidth = $state(0);
  let readingColumnWidth = $state(0);
  const wideRoom = $derived(wideRenderRoom(transcriptWidth, readingColumnWidth));
  $effect(() => {
    const scroll = scrollEl;
    const column = readingColumnEl;
    if (!scroll && !column) return;
    let hasPainted = false;
    let pendingScrollWidth: number | undefined;
    let pendingScrollHeight: number | undefined;
    let pendingColumnWidth: number | undefined;
    let cancelled = false;
    const flush = () => {
      if (pendingScrollWidth !== undefined) transcriptWidth = pendingScrollWidth;
      if (pendingScrollHeight !== undefined) scrollerHeight = pendingScrollHeight;
      if (pendingColumnWidth !== undefined) readingColumnWidth = pendingColumnWidth;
    };
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === scroll) {
          pendingScrollWidth = entry.contentRect.width;
          pendingScrollHeight = entry.contentRect.height;
        } else if (entry.target === column) {
          pendingColumnWidth = entry.contentRect.width;
        }
      }
      if (hasPainted) flush();
    });
    if (scroll) ro.observe(scroll);
    if (column) ro.observe(column);
    void afterPaint().then(() => {
      if (cancelled) return;
      hasPainted = true;
      flush();
    });
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  });
  let endFollow: ReturnType<typeof createEndFollow> | undefined;
  $effect(() => {
    if (!scrollEl) return;
    const follower = createEndFollow(scrollEl, untrack(() => viewState.position) === null);
    endFollow = follower;
    return () => { follower.destroy(); endFollow = undefined; };
  });
  function followEnd() {
    if (!isVisible || waitingForHistory || arrival.pending) return;
    endFollow?.follow(isTurnLive);
  }
  let hovered = $state(false);
  let findBarRef: FindBar | null = $state(null);
  async function jumpToHistory(target: SessionSearchTarget, wanted: () => boolean) {
    const current = sess;
    if (!current || !wanted()) return "stale";
    endFollow?.release();
    const result = await historyWindow.jump(current, target, readFindHistory, () => sess === current && wanted());
    await tick();
    return result;
  }

  const find = new ConversationFind(
    () => sess?.messages ?? [],
    () => visibleMessages,
    async (match, wanted) => {
      let messageId = match.messageId;
      if (match.target) {
        const target = match.target;
        let message = visibleMessages.find((row) => searchTargetMatches(target, row));
        if (!message) {
          if (await jumpToHistory(target, () => isVisible && wanted()) !== "loaded") return null;
          const anchorId = historyWindow.forSession(sess)?.anchorId;
          message = visibleMessages.find((row) => row.id === anchorId)
            ?? visibleMessages.find((row) => searchTargetMatches(target, row));
        }
        if (!message) return null;
        messageId = message.id;
      }
      if (!wanted() || !isVisible) return null;
      endFollow?.release();
      find.show(match, messageId);
      const resolved = { messageId, occurrence: match.occurrence };
      const revealed = await revealTranscriptMatch({
        match: resolved, turns, turnId: messageTurns.get(messageId), virtualizer,
        expand: (turn) => { turnExpansion.set(turn.id, true); void session.toolHistory.load(turn.tools); },
        elements: () => wanted() && isVisible ? { messages: messagesEl, scroll: scrollEl } : { messages: null, scroll: null },
        highlight: (messages) => find.highlighter.update(messages, find.query, resolved),
      });
      if (revealed && wanted() && isVisible) viewState.position = virtualizer.position();
      return revealed ? messageId : null;
    },
  );
  $effect(() => () => find.destroy());

  $effect(() => {
    const element = scrollEl;
    if (!outerScrollbar || !element || !isVisible) return;
    return untrack(() => outerScrollbar.register(element));
  });
  let historyError = $state("");
  let expandingHistory = $state(false);
  let loadingOlder = false;
  const waitingForHistory = $derived(!!sess?.loadingHistory && sess.messages.length === 0);
  const arrival = new ConversationArrival({
    viewState: untrack(() => viewState),
    scroll: () => scrollEl,
    follower: () => endFollow,
    openingSearch: () => searchNavigation.opening,
    pendingRowData: () => (sess ? session.lifecycle.pendingTurnSnapshots(sess.id) : undefined),
    onSettled: () => backfillShortTranscript(),
  });
  const showsCloudPane = $derived(
    !!sess && sess.messages.length === 0 && (isHostAway || !!cloudRead?.view),
  );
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
  async function jumpToEnd() {
    requestInputFocus({ tabId });
    await arrival.jumpToEnd(() => isVisible);
    handleScroll();
  }
  const searchNavigation = new SearchMessageNavigation({
    hostId: () => sessionHostId ?? null, sessionId: () => sess?.id ?? "",
    ready: () => isVisible && !!sess && !sess.loadingHistory && !!scrollEl,
    messages: () => visibleMessages, hasOlder: () => sess?.historyTruncated ?? false,
    jump: (target) => jumpToHistory(target, () => isVisible),
    loadOlder: () => session.lifecycle.expandHistory(tabId),
    stillWanted: () => isVisible,
    reveal: async (messageId, word) => {
      await tick(); endFollow?.release(); await find.openAt(messageId, word);
      viewState.position = virtualizer.position();
    },
    unavailable: (error) => toasts.error("Could not open the matching message", {
      description: error instanceof Error ? error.message : "The message is no longer available",
    }),
  });
  $effect(() => {
    const sessionId = sess?.id;
    if (!sessionId || !isVisible || !scrollEl || waitingForHistory) return;
    return untrack(() => arrival.open());
  });

  function backfillShortTranscript() {
    const el = scrollEl;
    if (
      el && isVisible && !arrival.pending &&
      el.clientHeight > 0 &&
      el.scrollHeight <= el.clientHeight &&
      hasOlderTurnsToLoad && !historyError
    ) {
      void maybeLoadOlder();
    }
  }

  const nearTop = (el: HTMLElement) => shouldReadOlderHistory({
    scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, atEnd: endFollow?.atEnd ?? false,
  });
  async function maybeLoadOlder(opts?: { force?: boolean }) {
    const el = scrollEl;
    if (!el || loadingOlder || waitingForHistory || arrival.pending || searchNavigation.opening || (find.isOpen && !opts?.force)) return;
    if (!opts?.force && !nearTop(el)) return;
    if (!hasOlderTurnsToLoad || (historyError && !opts?.force)) return;

    loadingOlder = true;
    historyError = "";
    endFollow?.hold();
    try {
      expandingHistory = true;
      await session.lifecycle.expandHistory(tabId);
      await tick();
    } catch (error) {
      historyError = error instanceof Error ? error.message : "Could not load earlier messages.";
    } finally {
      expandingHistory = false;
      loadingOlder = false;
    }
    backfillShortTranscript();
    if (isVisible && !arrival.pending && !historyError) void maybeLoadOlder();
  }

  function handleScroll() {
    const el = scrollEl;
    if (!el || !isVisible || arrival.pending) return;
    if (arrival.jumpingToEnd) return;
    endFollow?.measure();
    arrival.isAwayFromEnd = !(endFollow?.atEnd ?? true);
    viewState.position = endFollow?.atEnd ? null : virtualizer.position();
    if (nearTop(el)) void maybeLoadOlder();
  }

  async function revealAll() {
    if (sess?.historyTruncated) {
      expandingHistory = true;
      try {
        await session.lifecycle.expandHistory(tabId, { full: true });
      } finally {
        expandingHistory = false;
      }
    }
    await tick();
  }

  const childAsks = $derived(childRequests(sess?.messages ?? []));

  const scrollTrigger = $derived.by(() => {
    const msgCount = sess?.messages.length ?? 0;
    const permLen = sess?.permissionQueue?.length ?? 0;
    const qLen = sess?.questionQueue?.length ?? 0;
    const outbound = sess?.outboundPrompts?.length ?? 0;
    return `${msgCount}:${permLen}:${qLen}:${outbound}:${childAsks.length}`;
  });

  let previousQuestionCount = 0;
  let hasMountedScrollTrigger = false;
  $effect(() => {
    void scrollTrigger;
    const questionCount = sess?.questionQueue?.length ?? 0;
    const questionMounted = previousQuestionCount === 0 && questionCount > 0;
    previousQuestionCount = questionCount;
    if (!hasMountedScrollTrigger) {
      hasMountedScrollTrigger = true;
      if (!questionMounted) return;
    }
    if (isVisible && endFollow?.atEnd) {
      if (questionMounted) {
        endFollow?.hold();
        requestAnimationFrame(() => {
          const el = scrollEl;
          const card = el?.querySelector<HTMLElement>(
            '[data-testid="question-card"]',
          );
          if (!el || !card || !isVisible) return;
          const scrollRect = el.getBoundingClientRect();
          const cardRect = card.getBoundingClientRect();
          el.scrollTop = questionAnchorScrollTop(
            el.scrollTop,
            cardRect.top - scrollRect.top,
            el.clientHeight,
          );
          endFollow?.release();
        });
      } else {
        requestAnimationFrame(followEnd);
      }
    }
  });

  let questionSlotEl: HTMLDivElement | null = $state(null);
  let answeredRoom = $state<{ sessionId: string; runStartedAt: number; px: number } | null>(null);
  let questionShown = false;
  $effect.pre(() => {
    const isShown = (sess?.questionQueue?.length ?? 0) > 0;
    const wasShown = questionShown;
    questionShown = isShown;
    if (!wasShown || isShown) return;
    untrack(() => {
      const el = scrollEl;
      const column = readingColumnEl;
      const slot = questionSlotEl;
      const runStartedAt = sess?.currentTurnStartedAt;
      if (!el || !column || !slot || !sess || !runStartedAt || !isVisible || !isTurnLive) return;
      const px = answeredQuestionRoom({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        contentHeight: column.getBoundingClientRect().height,
        cardHeight: slot.getBoundingClientRect().height,
      });
      if (px !== null) answeredRoom = { sessionId: sess.id, runStartedAt, px };
    });
  });
  const answeredRoomHeight = $derived(
    answeredRoom && isTurnLive && answeredRoom.sessionId === sess?.id && answeredRoom.runStartedAt === sess.currentTurnStartedAt
      ? `${answeredRoom.px}px`
      : undefined,
  );

  const hasOlderTurnsToLoad = $derived(!detachedHistory && (sess?.historyTruncated ?? false));

  function loadHistoryGap(direction: "older" | "newer") {
    const current = sess;
    if (!current) return;
    endFollow?.hold();
    void historyWindow.loadGap(current, direction, readFindHistory, () => sess === current);
  }

  const showMessageNavigation = $derived(shell.hasProjectPanel);
  const buildNavItems = createNavItemBuilder();
  const navItems = $derived(
    showMessageNavigation ? buildNavItems(sess?.messages ?? []) : [],
  );

  async function prepareMinimapNavigate(id: string) {
    const turnId = messageTurns.get(id);
    if (!turnId) return;
    endFollow?.release();
    await virtualizer.reveal(turnId);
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
  const showSessionActions = $derived(!!tab && showActions && !isHostAway);
  let activityReservedWidth = $state(0);

  const turns = $derived(detachedHistory ? detachedTranscript.turns.concat(transcript.turns) : transcript.turns);
  const messageTurns = {
    get: (id: string) => detachedTranscript.messageTurns.get(id) ?? transcript.messageTurns.get(id),
  };
  function navigationTop(id: string): number | undefined {
    const turnId = messageTurns.get(id);
    return turnId ? virtualizer.top(turnId) : undefined;
  }
  function toggleTurn(id: string, expanded: boolean) {
    endFollow?.hold();
    turnExpansion.set(id, !expanded);
    if (!expanded) void session.toolHistory.load(turns.find((turn) => turn.id === id)?.tools ?? []);
  }

  async function openFind() {
    find.isOpen = true;
    await tick();
    await findBarRef?.focusInput();
  }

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

  function closeFind() {
    find.close();
    requestInputFocus({ tabId });
  }

  let pendingFind: Promise<void> | undefined;
  async function updateFindQuery(value: string) {
    const revision = find.setQuery(value);
    const current = sess;
    const wanted = () => find.isCurrent(revision) && find.isOpen && isVisible && sess === current;
    const text = value.trim();
    const read = async () => {
      if (current?.historyTruncated && text && text.length <= 1024) {
        try {
          const result = await readFindHistory({ kind: "search", text });
          if (!wanted()) return;
          if (result?.page.findHits) find.setEarlier(result.page.findHits);
          else if (result) await session.lifecycle.expandHistory(tabId, { full: true });
        } catch {
          if (wanted()) toasts.error("Could not search earlier activity");
        }
      }
      if (!wanted()) return;
      await runFind(1);
    };
    const pending = read();
    pendingFind = pending;
    try {
      await pending;
    } finally {
      if (pendingFind === pending) pendingFind = undefined;
    }
  }

  async function runFind(direction: 1 | -1) {
    try {
      if (find.matches.length) await find.step(direction);
      else find.paint(messagesEl);
    } catch {
      if (find.isOpen && isVisible) toasts.error("Could not open the matching message");
    }
    if (find.isOpen && isVisible) void findBarRef?.focusInput(false);
  }

  async function navigateFind(direction: 1 | -1) {
    const pending = pendingFind;
    await pending;
    if (find.isOpen && isVisible && (!pendingFind || pending === pendingFind)) await runFind(direction);
  }

  $effect(() => {
    if (!find.isOpen) {
      find.highlighter.clear();
      return;
    }
    void virtualizer.range;
    void virtualizer.pinnedKeys;
    void find.matches;
    void find.active;
    void tick().then(() => find.paint(messagesEl));
  });

  function handleRetry() {
    session.dispatch.retryLastMessage(tabId);
  }

  const sessionChangedFiles = $derived(sess?.sessionChangedFiles ?? []);
  const turnSnapshots = $derived(
    sess ? (session.lifecycle.turnSnapshots[sess.id] ?? []) : [],
  );
  $effect(() => {
    if (!settings.showDiffSummaryAfterTurn || !sess?.agentSessionId) return;
    if (sess.id in session.lifecycle.turnSnapshots) return;
    const sessionId = sess.id;
    untrack(() => void session.lifecycle.refreshTurnSnapshots(sessionId));
  });

  useKeybinding("conversation.find", () => openFind(), {
    enabled: () => tabId === session.focusedChatTabId,
  });

  useKeybinding("conversation.close-find", closeFind, {
    enabled: () => find.isOpen && tabId === session.focusedChatTabId,
  });

  useKeybinding(
    "conversation.scroll-top",
    async () => {
      if (!scrollEl) return;
      await revealAll();
      endFollow?.release();
      if (scrollEl) scrollConversationTo(scrollEl, 0);
    },
    { enabled: () => tabId === session.focusedChatTabId },
  );

  useKeybinding(
    "conversation.scroll-bottom",
    () => void jumpToEnd(),
    { enabled: () => tabId === session.focusedChatTabId },
  );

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
  let scrollerHeight = $state(0);
  const reservedTurn = $derived.by(() => {
    const turnId = firstMessageId ? messageTurns.get(firstMessageId) : undefined;
    if (!turnId || turnId !== turns.at(-1)?.id) return undefined;
    return { key: turnId, minHeight: newTurnMinHeight(scrollerHeight, reservesBandRoom ? CRUMB_OFFSET : 0) };
  });
  $effect(() => {
    const handler = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      const detail: { tabId?: string; sent?: { firstMessageId?: string } } = e.detail;
      if (detail?.tabId && detail.tabId !== tabId) return;
      if (!isVisible) return;
      if (detail.sent?.firstMessageId) firstMessageId = detail.sent.firstMessageId;
      if (detail.sent) endFollow?.glideAfterPaint();
      else requestAnimationFrame(() => endFollow?.jump());
    };
    window.addEventListener("solus:scroll-conversation-bottom", handler);
    return () =>
      window.removeEventListener("solus:scroll-conversation-bottom", handler);
  });

  $effect(() => {
    const el = scrollEl;
    const content = readingColumnEl;
    if (!el || !content) return;
    let initial = true;
    const ro = new ResizeObserver(() => {
      if (initial) {
        initial = false;
        return;
      }
      if (el.clientHeight > 0 && el.scrollHeight <= el.clientHeight && hasOlderTurnsToLoad) {
        backfillShortTranscript();
        return;
      }
      followEnd();
    });
    ro.observe(el);
    ro.observe(content);
    return () => ro.disconnect();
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
  {#if cloudRead?.view}<SessionCloudRead {tabId} view={cloudRead.view} placement="pane" awayHostId={isHostAway ? sessionHostId : null} />{:else}<div class="h-full"></div>{/if}
{:else if tab && sess}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    onmouseenter={() => (hovered = true)}
    onmouseleave={() => (hovered = false)}
    class="flex h-full min-h-0 flex-col [anchor-name:--solus-conversation] [anchor-scope:--solus-conversation]"
    data-slot="conversation"
    aria-busy={waitingForHistory || arrival.pending}
  >
    <div class="cv-root relative min-h-0 flex-1">
      {#if hidesTranscript}
        <div class="pointer-events-none absolute inset-0">
          <ConversationLoading />
        </div>
      {/if}
      {#if find.isOpen}
        <div
          class="absolute right-3 z-20"
          style:top="{conversationFindTopInset(reservesBandRoom)}px"
        >
          <FindBar
            bind:this={findBarRef}
            query={find.query}
            current={find.position}
            total={find.matches.length}
            onQueryChange={updateFindQuery}
            onNext={() => navigateFind(1)}
            onPrev={() => navigateFind(-1)}
            onClose={closeFind}
            placeholder="Find in conversation"
            ariaLabel="Find in conversation"
            debounceMs={120}
          />
        </div>
      {/if}
      <div
        bind:this={scrollEl}
        data-slot="transcript"
        data-conversation-tab-id={tabId}
        class:outer-scroll-source={!!outerScrollbar}
        class="conversation-selectable h-full overflow-y-auto overflow-x-hidden px-4 pt-1 pb-[var(--solus-composer-inset,0px)] transition-opacity duration-300 motion-reduce:transition-none"
        style="overscroll-behavior-y:contain;overflow-anchor:none"
        onscroll={handleScroll}
      >
        <div
          bind:this={readingColumnEl}
          style:min-height={answeredRoomHeight}
          class="w-full"
          class:opacity-0={hidesTranscript}
          inert={hidesTranscript}
          style="max-width:var(--solus-reading-max);margin-inline:auto;--transcript-gutter:{Math.max(0, (transcriptWidth - readingColumnWidth) / 2)}px;--wide-render-room:{wideRoom}px{reservesBandRoom
            ? `;padding-top:${CRUMB_OFFSET}px`
            : ''}"
        >
          {#if detachedHistory?.older}
            <HistoryGap older loading={historyWindow.loading === "older"} busy={!!historyWindow.loading}
              error={historyWindow.error?.direction === "older" ? historyWindow.error.message : undefined}
              load={() => loadHistoryGap("older")} />
          {/if}
          {#if hasOlderTurnsToLoad || (!detachedHistory && historyError)}
            <div class="flex h-12 items-center justify-center">
              {#if expandingHistory}
                <div class="flex w-full flex-col gap-2 px-3" role="status" aria-busy="true" aria-label="Loading earlier messages">
                  <Skeleton class="h-3 w-3/4" />
                  <Skeleton class="h-3 w-1/2" />
                </div>
              {:else if historyError}
                <div role="alert" class="flex min-w-0 items-center gap-2 text-sm">
                  <span class="truncate">{historyError}</span>
                  <button type="button" class="shrink-0 underline" onclick={() => void maybeLoadOlder({ force: true })}>Retry</button>
                </div>
              {:else if runtime.isTouchDevice}
                <button
                  type="button"
                  class="flex h-8 cursor-pointer items-center rounded-full border-0 bg-(--card) px-3.5 text-xs font-medium text-(--solus-text-primary) shadow-[shadow:var(--elev-ring)] transition-transform duration-[120ms] active:scale-[0.96] [-webkit-tap-highlight-color:transparent]"
                  onclick={() => void maybeLoadOlder({ force: true })}
                >
                  Load earlier turns
                </button>
              {/if}
            </div>
          {/if}

          {#if hostStarter && !hasOlderTurnsToLoad && !detachedHistory?.older}
            <SessionOriginDivider origin={hostStarter} />
          {/if}

          <VirtualTranscript {tabId}
            {turns}
            {virtualizer}
            {reservedTurn}
            scrollElement={scrollEl}
            paintReady={!waitingForHistory && !arrival.pending}
            followingEnd={() => !!(endFollow?.atEnd && !viewState.position)}
            active={isVisible}
            bind:element={messagesEl}
          >
            {#snippet children(turn: Turn, turnIdx: number, burst: UserBurst)}
              {#if detachedHistory?.newer && turn.id === recentFirstTurn}
                <HistoryGap loading={historyWindow.loading === "newer"} busy={!!historyWindow.loading}
                  error={historyWindow.error?.direction === "newer" ? historyWindow.error.message : undefined}
                  load={() => loadHistoryGap("newer")} />
              {/if}
              <ConversationTurn {turn} {burst} {tabId} index={turnIdx} total={turns.length}
                nextStartedAt={turns[turnIdx + 1]?.startedAt ?? null}
                expanded={turnExpansion.get(turn.id) ?? (turnIdx === turns.length - 1 && turn.end?.kind === "failed" && hasVisibleTurnBody(turn))}
                {isAwaitingInput} {activityLabel} {setupLabel} turnStart={sess.currentTurnStart}
                providerStartup={turnIdx === turns.length - 1 && turn.live ? sess.providerStartup : undefined}
                hasBackgroundWork={showsBackgroundWork(sess.status, !!sess.backgroundWorkRunning)}
                onStopBackgroundWork={stopBackgroundWork}
                attempt={sess.retryAttempt ?? 1} history={session.toolHistory}
                onToggle={(expanded) => toggleTurn(turn.id, expanded)} onRetry={handleRetry}
                serverId={runHost(sess.run)} {transcriptItem}
                settledSetupCard={turnIdx === turns.length - 1 && sess.statusCard?.status === "done" ? sess.statusCard : undefined} />
              {#if settings.showDiffSummaryAfterTurn}
                <TurnChangesSummary {tabId} sessionId={sess.id} {turns} {turnIdx} {turnSnapshots} />
              {/if}
            {/snippet}
          </VirtualTranscript>

          <PendingHandoffDivider session={sess} />
          {#if cloudRead?.view}<SessionCloudRead {tabId} view={cloudRead.view} placement="notice" />{/if}

          {#snippet transcriptItem(item: GroupedItem, skipMotion: boolean, burst?: UserBurst, replySegments?: ReplySegment[])}
            <TranscriptItem {item} {skipMotion} {burst} {replySegments} {tabId} {linkContext}
              {activeHandoffDivider} {activeHandoffTargetModel}
              navigateToSourceSession={navigateToSourceSession} />
          {/snippet}

          <div class="relative z-[7]">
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

          {#if sess.questionQueue.length > 0}
            <div bind:this={questionSlotEl}>
            {#if sess.questionQueue[0].kind === "secret"}
              {#key sess.questionQueue[0].questionId}
                <SecretRequestCard tabId={tab.id} request={sess.questionQueue[0]} />
              {/key}
            {:else if sess.questionQueue[0].kind === "host-link"}
              {#key sess.questionQueue[0].questionId}
                <AddMachineCard tabId={tab.id} request={sess.questionQueue[0]} />
              {/key}
            {:else if sess.questionQueue[0].kind === "host-providers" && sess.questionQueue[0].hostProviders}
              {#key sess.questionQueue[0].questionId}
                <HostProvidersCard tabId={tab.id} request={sess.questionQueue[0]} ask={sess.questionQueue[0].hostProviders} />
              {/key}
            {:else if sess.questionQueue[0].kind === "continue-host" && sess.questionQueue[0].continueHost}
              {#key sess.questionQueue[0].questionId}
                <ContinueHostCard tabId={tab.id} request={sess.questionQueue[0]} ask={sess.questionQueue[0].continueHost} />
              {/key}
            {:else if sess.questionQueue[0].kind === "cloud-machine" && sess.questionQueue[0].cloudMachine}
              {#key sess.questionQueue[0].questionId}
                <CloudMachineCard tabId={tab.id} request={sess.questionQueue[0]} ask={sess.questionQueue[0].cloudMachine} />
              {/key}
            {:else}
              <QuestionCard
                tabId={tab.id}
                request={sess.questionQueue[0]}
                provider={sess.run.provider}
              />
            {/if}
            </div>
          {:else if sess.permissionQueue.length === 0}
            <ChildRequestSlot tabId={tab.id} requests={childAsks} />
          {/if}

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
          <SessionLifecycleLine tabId={tab.id} />
          <QueuedPromptGroup tabId={tab.id} />
          <SuggestionGroup tabId={tab.id} />
          <ComposingLine serverId={runHost(sess.run)} sessionId={sess.id} />

          {#if showSessionActions}
            <div class="min-h-10"></div>
          {/if}
        </div>
      </div>

      {#if showMessageNavigation}
        <ConversationMinimap
          items={navItems}
          windowStart={virtualizer.range.start}
          geometryRevision={virtualizer.revision}
          topForMessage={navigationTop}
          {scrollEl}
          isActive={isVisible}
          prepareNavigate={prepareMinimapNavigate}
        />
      {/if}

      {#if showSessionActions}
        <SessionActionRow
          {tabId}
          {paneId}
          isAwayFromEnd={arrival.isAwayFromEnd}
          onJumpToEnd={jumpToEnd}
          leftReservedWidth={showActivityStrip ? activityReservedWidth : 0}
        />
      {/if}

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
    </div>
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
  .transcript-fade {
    transition: transform var(--solus-composer-fold-duration, 0ms)
      var(--solus-composer-fold-easing, linear);
  }
  @media (prefers-reduced-motion: reduce) {
    .activity-strip,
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
