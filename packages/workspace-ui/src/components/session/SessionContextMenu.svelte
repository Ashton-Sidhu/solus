<script lang="ts">
  import { tick } from "svelte";
  import TaskIcon from "../ui/TaskIcon.svelte";
  import UnreadDot from "./UnreadDot.svelte";
  import {
    Archive as ArchiveIcon,
    AtSign as AtSignIcon,
    ArchiveRestore as ArchiveRestoreIcon,
    Activity as ActivityIcon,
    Check as CheckIcon,
    FolderInput,
    GitFork as GitForkIcon,
    GitFork as TreeStructureIcon,
    Server as HostIcon,
    MessagesSquare as ChatsIcon,
    Copy as CopyIcon,
    Link as LinkIcon,
    Moon as MoonIcon,
    Unlink as UnlinkIcon,
    Pen as PencilSimpleIcon,
    Pin as PinIcon,
    PinOff as PinOffIcon,
    RefreshCw as ArrowsClockwiseIcon,
    CircleStop as StopCircleIcon,
    Share as ShareIcon,
    Sun as SunIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import { getSessionSidebarStore, getWorkspaceContext, hosts, sharesStore } from "../../contexts";
  import { sessionTitle } from "../../lib/sessionUtils";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as ContextMenu from "../ui/context-menu";
  import { sessionPinAction } from "./lib/session-actions";
  import { CONTINUE_ON_HOST_LABEL } from "../servers/lib/continue-on-host";
  import { selectSessionRename } from "./lib/session-context-menu";
  import { SNOOZE_CHOICES, snoozeUntilFor } from "./lib/snooze";
  import { askInsights } from "../insights/lib/ask-insights";
  import { taskOfTab, unlinkTabFromTask } from "../../contexts/workspace/session-task-link";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { checkoutGit } from "../../contexts/workspace/run-location";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import PullRequestsMenu from "./PullRequestsMenu.svelte";
  import { prOpenTarget } from "./lib/pr-open-target";
  import type { PrChoice } from "./lib/sidebar-rows";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { referenceSessionsInPrompt } from "../../lib/session-drag";
  import { referenceForListed, referenceForTab, type SessionReferenceSources } from "./lib/session-reference";

  interface Props {
    x: number;
    y: number;
    /** The open tab this menu targets, if any. Session actions (fork, worktree,
     *  split, close) need a live tab; a pinned session that isn't open has none. */
    tabId?: string | null;
    /** Session id to copy when the target has no resolvable session (e.g. a
     *  pinned session that isn't currently open as a tab). */
    sessionId?: string | null;
    /** The host of `sessionId`. With it and no `tabId`, the menu finds the
     *  session's open tab itself, for a surface that may not read the tabs. */
    serverId?: string | null;
    /** The workspace variant surfaces split-pane actions; the sidebar can too. */
    showSplit?: boolean;
    /** Override for "Open in split" — pinned sessions resume before splitting. */
    onOpenInSplit?: () => void;
    /** Override for "Rename" — the sidebar edits its row in place instead of
     *  opening the dialog every other surface uses. */
    onStartRename?: (tabId: string) => void;
    /** Closed pinned sessions regenerate through their owning sidebar store. */
    onRegenerateTitle?: () => Promise<void> | void;
    /** What the sidebar's rows moved off themselves and into this menu. Omitted
     *  everywhere else: a compact tab has no user-set "done". */
    rowActions?: {
      /** Present only while something in the row is still working. */
      onStop?: () => void;
      done?: boolean;
      onToggleDone?: () => void;
      /** Applies a preset, or opens the picker when no time is given. */
      onSnooze?: (until?: number) => void;
      onWake?: () => void;
      /** Archives the row's session (docs/plans/session-archive.md). */
      onArchive?: () => void;
      /** Returns an archived session to the list. */
      onUnarchive?: () => void;
      /** Pins a listed session that has no open tab. */
      onPin?: () => Promise<void>;
    } | null;
    /** A sidebar can dismiss its row without closing the mounted tab. Other
     *  surfaces keep the ordinary workspace close behavior. */
    onCloseTab?: (tabId: string) => void;
    closeTabLabel?: string;
    closeTabIsDestructive?: boolean;
    /** Where the menu portals to. Overlay callers must keep the menu in their
     *  own layer so it paints above the surface that opened it. */
    portalTarget?: HTMLElement | null;
    onClose: () => void;
  }

  let {
    x,
    y,
    tabId: givenTabId = null,
    sessionId = null,
    serverId = null,
    showSplit = false,
    onOpenInSplit,
    onStartRename,
    onRegenerateTitle,
    rowActions = null,
    onCloseTab,
    closeTabLabel = "Close Tab",
    closeTabIsDestructive = true,
    portalTarget,
    onClose,
  }: Props = $props();

  const session = getWorkspaceContext();
  const sidebarStore = getSessionSidebarStore();

  const tabId = $derived(
    givenTabId ??
      (sessionId && serverId ? (session.tabIdForHostSession(sessionId, serverId) ?? null) : null),
  );
  const sess = $derived(tabId ? session.sessionFor(tabId) : null);
  // A member who may only read a shared session gets the menu's reading
  // actions; stopping, renaming, linking, settling, and snoozing are an editor's.
  const canDrive = $derived(canDriveSession(tabId ? session.serverIdFor(tabId) : serverId, sess?.id ?? sessionId));
  const copyableSessionId = $derived(sess?.agentSessionId ?? sessionId ?? null);
  /** Telemetry is keyed by Solus's own session id, not the provider thread's,
   *  so an open session answers from its tab and a closed one from the id the
   *  surface listed it under. */
  const insightsSessionId = $derived(sess?.id ?? sessionId ?? null);
  /** A session that never reached the provider has no turns to show. */
  const canOpenInsights = $derived(
    !!insightsSessionId && (!!sess?.agentSessionId || !!sessionId),
  );
  const unreadSessionId = $derived(sess?.id ?? sessionId);
  const unreadServerId = $derived(tabId ? session.serverIdFor(tabId) : serverId);
  const splitTabId = $derived(session.chatSurfaceTabId);
  const isSplit = $derived(!!tabId && tabId === splitTabId);
  const canSplit = $derived(showSplit && (!!tabId || !!onOpenInSplit));
  const isContinuingWorktree = $derived(
    !!tabId && session.ui.isContinuingInWorktree(tabId),
  );

  const referenceSources: SessionReferenceSources = {
    sessionFor: (id) => session.sessionFor(id),
    serverIdFor: (id) => session.serverIdFor(id),
    listed: (id) => sessionListStore.listed(id),
  };
  /** The chip this session adds to a prompt — the keyboard path of dragging
   *  its row onto the input bar. A conversation does not reference itself. */
  const promptReference = $derived(
    tabId
      ? tabId === session.onScreenTabId
        ? null
        : referenceForTab(referenceSources, tabId)
      : sessionId
        ? referenceForListed(referenceSources, sessionId)
        : null,
  );

  function referenceInPrompt() {
    const reference = promptReference;
    onClose();
    if (!reference) return;
    // After the menu has closed and given focus back, so the caret stays
    // after the chip.
    requestAnimationFrame(() => {
      if (!referenceSessionsInPrompt([reference]))
        toasts.info("Open a conversation to add this session to its prompt");
    });
  }

  async function markUnread() {
    const targetSessionId = unreadSessionId;
    const targetServerId = unreadServerId;
    onClose();
    if (!targetSessionId || !targetServerId) return;
    try {
      await session.metadata.markSessionUnread(targetServerId, targetSessionId);
    } catch (error) {
      toasts.error("Couldn't mark session unread", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
    requestInputFocus();
  }

  async function fork() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) await session.opening.forkTab(targetTabId);
  }

  const offersContinue = $derived(!!tabId && session.continuations.offers(tabId));
  const continueBlockedReason = $derived(offersContinue && tabId ? session.continuations.blockedReason(tabId) : null);

  function continueOnHost() {
    const targetTabId = tabId;
    onClose();
    if (!targetTabId) return;
    // The picker opens on the session's action row: the tab comes on screen first.
    session.selectTab(targetTabId);
    session.continuations.openPicker(targetTabId);
  }

  async function continueWorktree() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) await session.opening.continueInWorktree(targetTabId);
  }

  async function copySessionId() {
    // Read the id before onClose() unmounts this component and tears down the
    // derived it comes from.
    const id = copyableSessionId;
    onClose();
    if (!id) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(id);
      } else {
        // navigator.clipboard is unavailable on non-secure origins (e.g. the web
        // client served over plain http on a LAN). Fall back to execCommand.
        const ta = document.createElement("textarea");
        ta.value = id;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toasts.success("Session ID copied");
    } catch {
      toasts.error("Couldn't copy session ID");
    }
    requestInputFocus();
  }

  function startRename() {
    selectSessionRename({
      tabId,
      onStartRename,
      onDefaultRename: (targetTabId) => {
        session.ui.sessionRename = { tabId: targetTabId };
      },
      onClose,
    });
  }

  async function regenerateTitle() {
    const targetTabId = tabId;
    const regenerateClosedSession = onRegenerateTitle;
    onClose();
    const progress = toasts.progress("Regenerating session title…");
    try {
      if (regenerateClosedSession) await regenerateClosedSession();
      else if (targetTabId) await session.metadata.regenerateTabTitle(targetTabId);
      else {
        progress.dismiss();
        return;
      }
      progress.success("Session title regenerated");
    } catch (error) {
      progress.error(error instanceof Error ? error.message : "Couldn't regenerate session title");
    }
    requestInputFocus();
  }

  function openInSplit() {
    const targetTabId = tabId;
    const openTargetInSplit = onOpenInSplit;
    onClose();
    if (openTargetInSplit) openTargetInSplit();
    else if (targetTabId) session.openTabAsSurface(targetTabId);
  }

  function openInInsights() {
    const targetSessionId = insightsSessionId;
    onClose();
    if (targetSessionId) void askInsights({ kind: "session", sessionId: targetSessionId }, () => session.openInsights());
  }

  function closeSplit() {
    onClose();
    session.closeChatSurface();
    requestInputFocus();
  }

  function closeTab() {
    const targetTabId = tabId;
    onClose();
    if (!targetTabId) return;
    if (onCloseTab) onCloseTab(targetTabId);
    else sidebarStore.closeTabs([targetTabId]);
  }

  /** The task this session belongs to, or will join at its first prompt. */
  const linkedTask = $derived(tabId ? taskOfTab(session, tabId) : null);

  function linkToTask() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) session.ui.linkPrompt = { kind: "session-task", tabId: targetTabId };
  }

  function openTask() {
    const task = linkedTask;
    onClose();
    if (!task) return;
    session.goToTask(task.id, "click");
  }

  async function unlinkFromTask() {
    const targetTabId = tabId;
    onClose();
    if (!targetTabId) return;
    try {
      await unlinkTabFromTask(session, targetTabId);
    } catch (error) {
      toasts.error("Couldn't unlink the session from the issue", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
    requestInputFocus();
  }

  // The session's pull requests, in the same menu its sidebar chip opens: the
  // one place to open, unlink, and link them (docs/plans/session-pull-requests.md).
  const pullRequestServerId = $derived(tabId ? session.serverIdFor(tabId) : serverId);
  const pullRequestChoices = $derived(
    sess && pullRequestServerId
      ? sidebarStore.prChoicesForSession(pullRequestServerId, sess.id, tabId)
      : [],
  );

  // The session's pull request is read through the session's host.
  function openPullRequest(choice: PrChoice) {
    onClose();
    void session.prReview.openPullRequest(prOpenTarget(choice), { serverId: pullRequestServerId ?? undefined, via: "click" });
  }

  function unlinkPullRequest(choice: PrChoice): (() => void) | null {
    const unlink = sidebarStore.pullRequestUnlink(pullRequestServerId, sess?.id ?? null, choice);
    if (!unlink) return null;
    return () =>
      void unlink().catch((error) =>
        toasts.error("Couldn't unlink pull request", {
          description: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  async function linkPullRequest(url: string) {
    if (!sess || !pullRequestServerId) return;
    await sessionPullRequestsStore.link(pullRequestServerId, sess.id, url);
  }

  const pinAction = $derived(sessionPinAction(sidebarStore, {
    sessionId: unreadSessionId,
    serverId: unreadServerId,
    tabId,
    hasAgentSession: !!sess?.agentSessionId,
    isArchived: !!rowActions?.onUnarchive,
    pinListedSession: rowActions?.onPin,
  }));

  /** Sharing needs the session's host, which only an open tab names. */
  const hasSession = $derived(!!tabId && !!sess?.id);
  const canShare = $derived(hasSession && sharesStore.canShareFrom(session.serverIdFor(tabId!), "session"));

  function share() {
    const targetTabId = tabId;
    const current = sess;
    onClose();
    if (!targetTabId || !current?.id) return;
    sharesStore.open({
      serverId: session.serverIdFor(targetTabId),
      resource: { kind: "session", id: current.id },
      title: sessionTitle(current),
    });
  }
</script>

<ContextMenu.Root
  onOpenChange={(open) => {
    if (!open) onClose();
  }}
>
  <ContextMenu.PointTrigger {x} {y} />
  <ContextMenu.Content
    class="min-w-44"
    portalProps={portalTarget ? { to: portalTarget } : undefined}
  >
    {#if promptReference}
      <ContextMenu.Item onSelect={referenceInPrompt}>
        <AtSignIcon />
        Reference in Prompt
      </ContextMenu.Item>
    {/if}
    {#if copyableSessionId}
      <ContextMenu.Item onSelect={copySessionId}>
        <CopyIcon />
        Copy Session ID
      </ContextMenu.Item>
    {/if}
    {#if promptReference || copyableSessionId}
      <ContextMenu.Separator />
    {/if}
    <!-- Each item reads its action before onClose: closing clears the parent's
         menu state, and rowActions is a getter over it. -->
    <!-- Stopping a run and ticking a task off are the two things the sidebar's
         rows used to spend a button on each. They live here now: one is
         destructive, the other is the user's own verdict, and neither is worth
         four glyphs appearing under the cursor. -->
    {#if canDrive && rowActions?.onStop}
      <ContextMenu.Item
        onSelect={() => {
          const action = rowActions?.onStop;
          onClose();
          action?.();
        }}
      >
        <StopCircleIcon />
        Stop Run
      </ContextMenu.Item>
    {/if}
    {#if canDrive && rowActions?.onToggleDone}
      <ContextMenu.Item
        onSelect={() => {
          const action = rowActions?.onToggleDone;
          onClose();
          action?.();
        }}
      >
        <CheckIcon />
        {rowActions.done ? "Mark Not Done" : "Mark Done"}
      </ContextMenu.Item>
    {/if}
    {#if unreadSessionId && unreadServerId}
      <ContextMenu.Item onSelect={markUnread}>
        <UnreadDot size={14} />
        Mark Unread
      </ContextMenu.Item>
    {/if}
    {#if canDrive && rowActions?.onSnooze}
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger>
          <MoonIcon />
          Snooze
        </ContextMenu.SubTrigger>
        <ContextMenu.SubContent>
          {#each SNOOZE_CHOICES as choice (choice.preset)}
            <ContextMenu.Item
              onSelect={() => {
                const action = rowActions?.onSnooze;
                onClose();
                action?.(snoozeUntilFor(choice.preset));
              }}
            >
              {choice.label}
            </ContextMenu.Item>
          {/each}
          <ContextMenu.Separator />
          <ContextMenu.Item
            onSelect={async () => {
              const action = rowActions?.onSnooze;
              onClose();
              await tick();
              action?.();
            }}
          >
            Pick date and time…
          </ContextMenu.Item>
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    {/if}
    {#if canDrive && rowActions?.onWake}
      <ContextMenu.Item onSelect={() => {
        const action = rowActions?.onWake;
        onClose();
        action?.();
      }}>
        <SunIcon />
        Wake now
      </ContextMenu.Item>
    {/if}
    <!-- Archive writes the reader's own view, so a member who may only read a
         shared session archives it too (docs/plans/shared-with-you.md §2). -->
    {#if rowActions?.onArchive}
      <ContextMenu.Item
        onSelect={() => {
          const action = rowActions?.onArchive;
          onClose();
          action?.();
        }}
      >
        <ArchiveIcon />
        Archive
      </ContextMenu.Item>
    {/if}
    {#if rowActions?.onUnarchive}
      <ContextMenu.Item
        onSelect={() => {
          const action = rowActions?.onUnarchive;
          onClose();
          action?.();
        }}
      >
        <ArchiveRestoreIcon />
        Return to List
      </ContextMenu.Item>
    {/if}
    {#if (unreadSessionId && unreadServerId) || rowActions?.onArchive || rowActions?.onUnarchive || (canDrive && (rowActions?.onStop || rowActions?.onToggleDone || rowActions?.onSnooze || rowActions?.onWake))}
      <ContextMenu.Separator />
    {/if}
    {#if sess?.agentSessionId}
      <ContextMenu.Item onSelect={fork}>
        <GitForkIcon />
        Fork Session
        <ContextMenu.Shortcut>{comboHint("global.fork-tab")}</ContextMenu.Shortcut>
      </ContextMenu.Item>
      {#if !checkoutGit(sess?.run)?.worktreePath}
        <ContextMenu.Item disabled={isContinuingWorktree} onSelect={continueWorktree}>
          <TreeStructureIcon class={isContinuingWorktree ? "tab-status-spin" : ""} />
          {isContinuingWorktree ? "Creating Worktree…" : "Continue in Worktree"}
          {#if !isContinuingWorktree}
            <ContextMenu.Shortcut>{comboHint("global.continue-worktree")}</ContextMenu.Shortcut>
          {/if}
        </ContextMenu.Item>
      {/if}
      {#if offersContinue}
        <ContextMenu.Item disabled={!!continueBlockedReason} title={continueBlockedReason ?? undefined} onSelect={continueOnHost}>
          <HostIcon />
          {CONTINUE_ON_HOST_LABEL}
        </ContextMenu.Item>
      {/if}
      <ContextMenu.Separator />
    {/if}
    <!-- What the session belongs to. A session joins a task, and owns the pull
         requests it works on (docs/plans/session-pull-requests.md). -->
    {#if tabId && (canDrive || linkedTask)}
      {#if linkedTask}
        <ContextMenu.Item onSelect={openTask}>
          <TaskIcon />
          Open issue
        </ContextMenu.Item>
        {#if canDrive}
          <ContextMenu.Item onSelect={() => void unlinkFromTask()}>
            <UnlinkIcon />
            Unlink from issue
          </ContextMenu.Item>
        {/if}
      {:else}
        <ContextMenu.Item onSelect={linkToTask}>
          <LinkIcon />
          Link to issue…
        </ContextMenu.Item>
      {/if}
      {#if canDrive && sess?.agentSessionId}
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger>
            <GitPullRequestIcon />
            Pull Requests
            {#if pullRequestChoices.length}
              <ContextMenu.Shortcut class="tabular-nums">{pullRequestChoices.length}</ContextMenu.Shortcut>
            {/if}
          </ContextMenu.SubTrigger>
          <ContextMenu.SubContent class="w-[min(20rem,calc(100vw-2rem))] max-h-96 overflow-y-auto overscroll-contain">
            <PullRequestsMenu
              choices={pullRequestChoices}
              onOpen={openPullRequest}
              onUnlink={unlinkPullRequest}
              onLink={linkPullRequest}
            />
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      {/if}
      <ContextMenu.Separator />
    {/if}
    {#if pinAction}
      <ContextMenu.Item onSelect={() => {
        const action = pinAction;
        onClose();
        void action?.run();
      }}>
        {#if pinAction.isPinned}
          <PinOffIcon />
          Unpin
        {:else}
          <PinIcon />
          Pin
        {/if}
      </ContextMenu.Item>
    {/if}
    {#if tabId && canDrive}
      <ContextMenu.Item onSelect={startRename}>
        <PencilSimpleIcon />
        Rename
      </ContextMenu.Item>
    {/if}
    {#if unreadSessionId && unreadServerId && (sess?.agentSessionId || sess?.handoffPending || sessionId) && hosts.get(unreadServerId).supports("sessionWorkspace") && canDriveSession(unreadServerId, unreadSessionId, "edit")}
      <ContextMenu.Item onSelect={() => {
        const target = { sessionId: unreadSessionId!, serverId: unreadServerId! };
        onClose();
        session.ui.sessionWorkspace = target;
      }}>
        <FolderInput />
        Move to project…
      </ContextMenu.Item>
    {/if}
    {#if canDrive && (tabId || onRegenerateTitle)}
      <ContextMenu.Item onSelect={regenerateTitle}>
        <ArrowsClockwiseIcon />
        Regenerate title
      </ContextMenu.Item>
    {/if}
    {#if canOpenInsights}
      <ContextMenu.Item onSelect={openInInsights}>
        <ActivityIcon />
        Open in Insights
      </ContextMenu.Item>
    {/if}
    {#if hasSession}
      <ContextMenu.Item onSelect={share} disabled={!canShare}>
        <ShareIcon />
        Share…
        <ContextMenu.Shortcut>{comboHint("global.share")}</ContextMenu.Shortcut>
      </ContextMenu.Item>
    {/if}
    {#if canSplit}
      {#if isSplit}
        <ContextMenu.Item onSelect={closeSplit}>
          <ChatsIcon />
          Close Split
        </ContextMenu.Item>
      {:else}
        <ContextMenu.Item onSelect={openInSplit}>
          <ChatsIcon />
          Open in Split
        </ContextMenu.Item>
      {/if}
    {/if}
    {#if tabId}
      <ContextMenu.Item
        variant={closeTabIsDestructive ? "destructive" : "default"}
        onSelect={closeTab}
      >
        <XIcon />
        {closeTabLabel}
      </ContextMenu.Item>
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
