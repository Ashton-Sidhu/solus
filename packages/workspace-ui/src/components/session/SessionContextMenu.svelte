<script lang="ts">
  import { tick } from "svelte";
  import TaskIcon from "../ui/TaskIcon.svelte";
  import UnreadDot from "./UnreadDot.svelte";
  import {
    AlarmClockOff,
    Archive as ArchiveIcon,
    AppWindow as WindowIcon,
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
  import { copyText, toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as ContextMenu from "../ui/context-menu";
  import { sessionPinAction } from "./lib/session-actions";
  import { CONTINUE_ON_HOST_LABEL } from "../servers/lib/continue-on-host";
  import { selectSessionRename } from "./lib/session-context-menu";
  import { SNOOZE_CHOICES, snoozeUntilFor } from "./lib/snooze";
  import { askInsights } from "../insights/lib/ask-insights";
  import { issuesOfTab, unlinkTabFromIssue } from "../../contexts/workspace/session-task-link";
  import { sessionReferenceHref } from "@solus/contracts/session-link";
  import type { Issue } from "@solus/contracts/task-types";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { checkoutGit } from "../../contexts/workspace/run-location";
  import PullRequestsMenu from "./PullRequestsMenu.svelte";
  import IssuesMenu from "./IssuesMenu.svelte";
  import { prOpenTarget } from "./lib/pr-open-target";
  import type { PrChoice } from "./lib/sidebar-rows";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { referenceForListed, referenceForTab, type SessionReferenceSources } from "./lib/session-reference";

  interface Props {
    x: number;
    y: number;
    tabId?: string | null;
    sessionId?: string | null;
    serverId?: string | null;
    showSplit?: boolean;
    onMoveProject?: (target: { sessionId: string; serverId: string }) => void;
    onOpenInSplit?: () => void;
    onStartRename?: (tabId: string) => void;
    onRegenerateTitle?: () => Promise<void> | void;
    rowActions?: {
      onStop?: () => void;
      done?: boolean;
      onToggleDone?: () => void;
      onSnooze?: (until?: number) => void;
      onDismissReminder?: () => void;
      onWake?: () => void;
      onArchive?: () => void;
      onUnarchive?: () => void;
      onPin?: () => Promise<void>;
    } | null;
    onCloseTab?: (tabId: string) => void;
    closeTabLabel?: string;
    closeTabIsDestructive?: boolean;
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
    onMoveProject,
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
  const canDrive = $derived(canDriveSession(tabId ? session.serverIdFor(tabId) : serverId, sess?.id ?? sessionId));
  const copyableSessionId = $derived(sess?.agentSessionId ?? sessionId ?? null);
  const insightsSessionId = $derived(sess?.id ?? sessionId ?? null);
  const canOpenInsights = $derived(
    !!insightsSessionId && (!!sess?.agentSessionId || !!sessionId),
  );
  const unreadSessionId = $derived(sess?.id ?? sessionId);
  const unreadServerId = $derived(tabId ? session.serverIdFor(tabId) : serverId);
  const splitTabId = $derived(session.chatSurfaceTabId);
  const isSplit = $derived(!!tabId && tabId === splitTabId);
  const canOpenWindow = $derived(!!tabId && !!sess && session.sessionWindows.isSupported);
  const isInOwnWindow = $derived(session.sessionWindows.isOpen(sess?.id));
  const canSplit = $derived(showSplit && (!!tabId || !!onOpenInSplit));
  const isContinuingWorktree = $derived(
    !!tabId && session.ui.isContinuingInWorktree(tabId),
  );

  const referenceSources: SessionReferenceSources = {
    sessionFor: (id) => session.sessionFor(id),
    serverIdFor: (id) => session.serverIdFor(id),
    listed: (id) => sessionListStore.listed(id),
  };
  const linkReference = $derived(
    (tabId && referenceForTab(referenceSources, tabId)) ||
      (sessionId && referenceForListed(referenceSources, sessionId)) ||
      null,
  );

  async function markUnread() {
    const targetSessionId = unreadSessionId;
    const targetServerId = unreadServerId;
    onClose();
    if (!targetSessionId || !targetServerId) return;
    try {
      await sessionListStore.reportReadAction(targetServerId, targetSessionId, { kind: "unread" });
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
    session.selectTab(targetTabId);
    session.continuations.openPicker(targetTabId);
  }

  async function continueWorktree() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) await session.opening.continueInWorktree(targetTabId);
  }

  async function copySessionId() {
    const id = copyableSessionId;
    onClose();
    if (!id) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(id);
      } else {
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

  async function copySessionLink() {
    const reference = linkReference;
    onClose();
    if (!reference) return;
    if (await copyText(sessionReferenceHref(reference))) toasts.success("Session link copied");
    else toasts.error("Couldn't copy session link");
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
    if (unreadServerId && unreadSessionId) sidebarStore.acknowledgeSession(unreadServerId, unreadSessionId);
    onClose();
    if (openTargetInSplit) openTargetInSplit();
    else if (targetTabId) session.openTabAsSurface(targetTabId);
  }

  function toggleSessionWindow() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) session.toggleSessionWindow(targetTabId);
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

  const linkedIssues = $derived(tabId ? issuesOfTab(session, tabId) : []);

  function linkToTask() {
    const targetTabId = tabId;
    onClose();
    if (targetTabId) session.ui.linkPrompt = { kind: "session-task", tabId: targetTabId };
  }

  function openTask(task: Issue) {
    onClose();
    session.goToTask(task.id, "click");
  }

  async function unlinkFromIssue(task: Issue) {
    const targetTabId = tabId;
    onClose();
    if (!targetTabId) return;
    try {
      await unlinkTabFromIssue(session, targetTabId, task);
    } catch (error) {
      toasts.error("Couldn't unlink the session from the issue", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
    requestInputFocus();
  }

  const pullRequestServerId = $derived(tabId ? session.serverIdFor(tabId) : serverId);
  const pullRequestChoices = $derived(
    sess && pullRequestServerId
      ? sidebarStore.prChoicesForSession(pullRequestServerId, sess.id, tabId)
      : [],
  );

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

  function linkPullRequest() {
    if (!sess || !pullRequestServerId) return;
    session.ui.linkPrompt = { kind: "session-pr", serverId: pullRequestServerId, sessionId: sess.id };
    onClose();
  }

  const pinAction = $derived(sessionPinAction(sidebarStore, {
    sessionId: unreadSessionId,
    serverId: unreadServerId,
    tabId,
    hasAgentSession: !!sess?.agentSessionId,
    isArchived: !!rowActions?.onUnarchive,
    pinListedSession: rowActions?.onPin,
  }));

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
    {#if linkReference}
      <ContextMenu.Item onSelect={copySessionLink}>
        <LinkIcon />
        Copy Session Link
      </ContextMenu.Item>
    {/if}
    {#if copyableSessionId}
      <ContextMenu.Item onSelect={copySessionId}>
        <CopyIcon />
        Copy Session ID
      </ContextMenu.Item>
    {/if}
    {#if linkReference || copyableSessionId}
      <ContextMenu.Separator />
    {/if}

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
    {#if canDrive && rowActions?.onDismissReminder}
      <ContextMenu.Item onSelect={() => {
        const dismiss = rowActions?.onDismissReminder;
        onClose();
        dismiss?.();
      }}>
        <AlarmClockOff />
        Dismiss reminder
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
    {#if tabId && (canDrive || linkedIssues.length)}
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger>
          <TaskIcon />
          Issues
          {#if linkedIssues.length}
            <ContextMenu.Shortcut class="tabular-nums">{linkedIssues.length}</ContextMenu.Shortcut>
          {/if}
        </ContextMenu.SubTrigger>
        <ContextMenu.SubContent class="w-[min(20rem,calc(100vw-2rem))] max-h-96 overflow-y-auto overscroll-contain">
          <IssuesMenu
            issues={linkedIssues}
            onOpen={openTask}
            onUnlink={canDrive ? (task) => void unlinkFromIssue(task) : undefined}
            onLink={canDrive ? linkToTask : undefined}
          />
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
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
              serverId={pullRequestServerId ?? null}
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
        if (onMoveProject) onMoveProject(target);
        else session.ui.sessionWorkspace = { ...target, anchor: { x, y } };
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
    {#if canOpenWindow}
      <ContextMenu.Item onSelect={toggleSessionWindow}>
        <WindowIcon />
        {isInOwnWindow ? "Return to Main Window" : "Open in Own Window"}
        <ContextMenu.Shortcut>{comboHint("global.toggle-session-window")}</ContextMenu.Shortcut>
      </ContextMenu.Item>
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
