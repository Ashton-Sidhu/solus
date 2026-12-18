<script lang="ts">
  import {
    ArrowDown as ArrowDownIcon,
    Activity as ActivityIcon,
    Bookmark as BookmarkIcon,
    Files as FilesIcon,
    GitFork as GitForkIcon,
    GitBranchPlus as WorktreeIcon,
    Server as HostIcon,
    Star as StarIcon,
    SquareTerminal as TerminalIcon,
  } from "@lucide/svelte";
  import {
    getSettingsContext,
    getWorkspaceContext,
    getSessionSidebarStore,
    getClientShellContext,
    getSessionEnvironmentStore,
    hosts,
    serversStore,
    toolsStore,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { openWorkspaceAgentSession, workspaceOpenState } from "../../lib/workspace-open";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as Popover from "../ui/popover";
  import SessionProgressButton from "./SessionProgressButton.svelte";
  import SessionActionButton from "./SessionActionButton.svelte";
  import SessionActionList from "./SessionActionList.svelte";
  import { openPromptStash, stashedPromptCount } from "../input/lib/prompt-stash.store.svelte";
  import { sessionComposerMode } from "../../contexts/sharing/resource-roles";
  import DiffSummaryCard from "../conversation/DiffSummaryCard.svelte";
  import { continueOnHostAnchor, type SessionAction } from "./lib/session-actions";
  import "./SessionActionRow.css";
  import { checkoutGit, runHost, workingPlace } from "../../contexts/workspace/run-location";
  import RunOnPicker from "../servers/RunOnPicker.svelte";
  import { CONTINUE_ON_HOST_LABEL } from "../servers/lib/continue-on-host";
  import type { Issue } from "@solus/contracts/task-types";
  import { GitPullRequestIcon, IssueOpenedIcon } from "../ui/octicons";
  import PrChip from "../session/PrChip.svelte";
  import IssueChip from "../session/IssueChip.svelte";
  import { prOpenTarget } from "../session/lib/pr-open-target";
  import { prChipForChoices, sidebarLinkedIssue, type PrChoice } from "../session/lib/sidebar-rows";
  import { taskRef } from "../tasks/lib/tasks-api";
  import { issuesOfTab, unlinkTabFromIssue } from "../../contexts/workspace/session-task-link";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";

  let {
    tabId,
    leftReservedWidth = 0,
    isAwayFromEnd = false,
    onJumpToEnd,
  }: {
    tabId: string;
    leftReservedWidth?: number;
    isAwayFromEnd?: boolean;
    onJumpToEnd?: () => void;
  } = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();
  const sidebarStore = getSessionSidebarStore();
  const theme = getSettingsContext();
  const shell = getClientShellContext();
  const tab = $derived(session.tabs[tabId]);
  const sess = $derived(session.sessionFor(tabId));

  const windowPanes = $derived(session.sessionWindows.panesFor(sess?.id));
  const sessionChangedFiles = $derived(sess?.sessionChangedFiles ?? []);
  const gitCwd = $derived(
    workingPlace(sess?.run)?.path,
  );
  const hasUncommittedChanges = $derived(
    (environmentStore.statusFor(runHost(sess?.run) ?? session.fallbackServerId, gitCwd)
      ?.uncommittedChanges.files.length ?? 0) > 0,
  );
  const showNativeDesktopActions = $derived(shell.supportsNativeSettings);
  const hasSessionChanges = $derived(sessionChangedFiles.length > 0);
  const isRunning = $derived(
    sess?.status === "running" || sess?.status === "connecting",
  );
  const isCreatingWorktree = $derived(session.ui.isContinuingInWorktree(tabId));
  const showOpenFiles = $derived(
    showNativeDesktopActions && hasUncommittedChanges && hasSessionChanges,
  );
  const sessionServerId = $derived(runHost(sess?.run));
  const openState = $derived(workspaceOpenState(sessionServerId, { readTools: false }));
  const hasWindowTerminal = $derived(windowPanes && gitCwd && gitCwd !== "~" && workingPlace(sess?.run)?.serverId === sessionServerId);
  const canOpenSessionTerminal = $derived(
    !!sess?.agentSessionId && !sess.forked && (openState.canOpenTerminal || openState.canCopySshCommand),
  );
  const terminalLabel = $derived.by(() => {
    if (openState.canCopySshCommand) return "Copy SSH command to resume session";
    const base = toolsStore.resolvedTerminal
      ? `Open session in ${toolsStore.resolvedTerminal.name}`
      : "Open session in terminal";
    return openState.isLocal ? base : `${base} (SSH)`;
  });
  const canPin = $derived(sidebarStore.canPinSession(sess?.id));
  const showContinueWorktree = $derived(
    !isRunning && !isCreatingWorktree && !checkoutGit(sess?.run)?.worktreePath,
  );
  const isPinned = $derived(
    sidebarStore.isPinned(sess?.id, runHost(sess?.run)),
  );

  const offersContinue = $derived(session.continuations.offers(tabId));
  const continueBlockedReason = $derived(offersContinue ? session.continuations.blockedReason(tabId) : null);
  const linkServerId = $derived(session.serverIdFor(tabId));
  const prChoices = $derived(sess ? sidebarStore.prChoicesForSession(linkServerId, sess.id, tabId) : []);
  const prChip = $derived(prChipForChoices(prChoices));
  const linkedIssues = $derived(issuesOfTab(session, tabId));
  const linkedIssue = $derived(sidebarLinkedIssue(linkedIssues));
  const canUnlinkIssue = $derived(!!sess && canDriveSession(linkServerId, sess.id));
  const showLinks = $derived(!!prChip || !!linkedIssue);
  let linksWidth = $state(0);

  const reservedWidth = $derived(
    Math.max(leftReservedWidth, showLinks ? linksWidth : 0),
  );

  const progress = $derived(sess?.progress ?? null);
  const hasProgress = $derived(!!progress && progress.totalSteps > 0);
  const progressAllDone = $derived(
    !!progress && progress.todos.every((t) => t.status === "completed"),
  );
  const progressFraction = $derived.by(() => {
    if (!progress || progress.totalSteps === 0) return 0;
    const done = progress.todos.filter((t) => t.status === "completed").length;
    const active = progress.todos.some((t) => t.status === "in_progress") ? 0.5 : 0;
    return Math.min(1, (done + active) / progress.totalSteps);
  });
  const progressHeader = $derived.by<string | null>(() => {
    if (!progress || progress.totalSteps === 0) return null;
    const active = progress.todos.find((t) => t.status === "in_progress");
    if (active) return active.content;
    if (progressAllDone) return "All steps complete";
    return progress.todos.find((t) => t.status === "pending")?.content ?? null;
  });
  let stepsOpen = $state(false);
  let reviewFilesOpen = $state(false);
  let isActionListOpen = $state(false);
  let rootEl: HTMLDivElement | null = $state(null);
  const isContinuePickerOpen = $derived(session.continuations.pickerTabId === tabId);
  function setContinuePickerOpen(next: boolean): void {
    if (!next && isContinuePickerOpen) session.continuations.closePicker();
  }
  const continueAnchor = $derived(isContinuePickerOpen ? continueOnHostAnchor(rootEl) : null);
  const rowId = $props.id();
  const filesAnchorId = `${rowId}-files`;

  $effect(() => {
    const handler = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      if (detail?.tabId && detail.tabId !== tabId) return;
      if (tabId !== session.focusedChatTabId || !showOpenFiles) return;
      reviewFilesOpen = true;
    };
    window.addEventListener("solus:review-changed-files", handler);
    return () => window.removeEventListener("solus:review-changed-files", handler);
  });

  function handleOpenTerminal() {
    if (!tab || !sessionServerId || !canOpenSessionTerminal) return;
    const ctx = session.ctxFor(tabId);
    const cwd = ctx.session.gitContext?.worktreePath || ctx.session.workingDirectory || "~";
    const agentId = ctx.session.provider ?? ctx.statusBar.activeAgent;
    void openWorkspaceAgentSession({
      serverId: sessionServerId,
      cwd,
      agentId,
      agentSessionId: ctx.session.agentSessionId,
      sessionId: ctx.session.sessionId,
      fallbackTerminalId: theme.fallbackTerminal,
    });
    requestInputFocus();
  }

  function openSessionInsights() {
    const sessionId = sess?.id;
    if (!sessionId) return;
    session.openInsightsSession(sessionId, "click", "companion");
  }

  function focusComposer() {
    requestInputFocus({ tabId });
  }

  function focusComposerOnMenuClose(event: Event) {
    event.preventDefault();
    focusComposer();
  }

  function openPullRequest(choice: PrChoice) {
    void session.prReview.openPullRequest(prOpenTarget(choice), { serverId: linkServerId, via: "click" });
    focusComposer();
  }

  function unlinkPullRequest(choice: PrChoice): (() => void) | null {
    const unlink = sidebarStore.pullRequestUnlink(linkServerId, sess?.id ?? null, choice);
    if (!unlink) return null;
    return () =>
      void unlink().then(
        () => {
          if (!prChip) focusComposer();
        },
        (error) =>
          toasts.error("Couldn't unlink pull request", {
            description: error instanceof Error ? error.message : String(error),
          }),
      );
  }

  function openIssue(issueId: string) {
    session.goToTask(issueId, "click");
    focusComposer();
  }

  async function unlinkIssue(issue: Issue) {
    try {
      await unlinkTabFromIssue(session, tabId, issue);
      if (!linkedIssue) focusComposer();
    } catch (error) {
      toasts.error("Couldn't unlink the session from the issue", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function handleTogglePin() {
    if (!canPin) return;
    void sidebarStore.togglePinnedSession(tabId).catch((error) =>
      toasts.error("Couldn't change the pin", { description: error instanceof Error ? error.message : String(error) }),
    );
    requestInputFocus();
  }

  function handleFork() {
    session.opening.forkTab(tabId);
    requestInputFocus();
  }

  function handleContinueWorktree(source?: "keybinding") {
    if (isCreatingWorktree) return;
    session.opening.continueInWorktree(tabId, source);
    requestInputFocus();
  }

  const jumpToEndAction = $derived<SessionAction | null>(
    onJumpToEnd && isAwayFromEnd
      ? {
          id: "end",
          label: "Jump to end",
          icon: ArrowDownIcon,
          shortcut: comboHint("conversation.scroll-bottom"),
          run: onJumpToEnd,
        }
      : null,
  );

  const rowActions = $derived.by((): SessionAction[] => {
    const actions: SessionAction[] = [];
    if (canPin) {
      actions.push({
        id: "pin",
        label: isPinned ? "Unpin session" : "Pin session to sidebar",
        icon: StarIcon,
        shortcut: comboHint("orb.pin"),
        run: handleTogglePin,
      });
    }
    if (showOpenFiles) {
      actions.push({
        id: "files",
        label: `Show ${sessionChangedFiles.length} changed file${sessionChangedFiles.length !== 1 ? "s" : ""}`,
        icon: FilesIcon,
        shortcut: windowPanes ? "" : comboHint("conversation.open-files"),
        run: () => (reviewFilesOpen = true),
      });
    }
    if (hasWindowTerminal) {
      actions.push({
        id: "terminal",
        label: "Open terminal in this window",
        icon: TerminalIcon,
        shortcut: comboHint("orb.open-terminal"),
        run: () => windowPanes?.select("terminal"),
      });
    } else if (canOpenSessionTerminal) {
      actions.push({
        id: "terminal",
        label: terminalLabel,
        icon: TerminalIcon,
        shortcut: openState.canOpenTerminal ? comboHint("orb.open-terminal") : "",
        run: handleOpenTerminal,
      });
    }
    actions.push({
      id: "fork",
      label: "Fork session into a new tab",
      icon: GitForkIcon,
      shortcut: comboHint("global.fork-tab"),
      run: handleFork,
    });
    if (showContinueWorktree) {
      actions.push({
        id: "worktree",
        label: "Continue in a new worktree",
        icon: WorktreeIcon,
        shortcut: comboHint("global.continue-worktree"),
        run: () => handleContinueWorktree(),
      });
    }
    if (offersContinue) {
      actions.push({
        id: "continue-on-host",
        label: CONTINUE_ON_HOST_LABEL,
        icon: HostIcon,
        shortcut: "",
        disabledReason: continueBlockedReason ?? undefined,
        run: () => session.continuations.openPicker(tabId),
      });
    }
    actions.push({
      id: "insights",
      label: "Open session in insights",
      icon: ActivityIcon,
      shortcut: "",
      run: openSessionInsights,
    });
    const stashCount = stashedPromptCount(sess?.organizationId ?? serversStore.activeOrganizationId);
    if (sess && stashCount > 0 &&
        !sess.readOnlyReason && !hosts.get(runHost(sess.run)).me.isGuest &&
        sessionComposerMode(runHost(sess.run), sess.id) !== "view") {
      actions.push({
        id: "prompt-stash",
        label: `Open prompt stash (${stashCount} saved)`,
        icon: BookmarkIcon,
        shortcut: "",
        count: stashCount,
        run: () => openPromptStash(tabId),
      });
    }
    return actions;
  });

  const linkActions = $derived<SessionAction[]>([
    ...prChoices.map((choice) => ({
      id: `pull-request:${choice.targetScope}#${choice.number}`,
      label: `Open pull request #${choice.number}: ${choice.pullRequest?.title || choice.title}`,
      icon: GitPullRequestIcon,
      shortcut: "",
      run: () => openPullRequest(choice),
    })),
    ...linkedIssues.map((issue) => ({
      id: `issue:${issue.id}`,
      label: taskRef(issue) ? `Open issue ${taskRef(issue)}: ${issue.title}` : `Open issue: ${issue.title}`,
      icon: IssueOpenedIcon,
      shortcut: "",
      run: () => openIssue(issue.id),
    })),
  ]);

  const listActions = $derived.by(() => {
    const actions = jumpToEndAction ? [jumpToEndAction, ...rowActions] : [...rowActions];
    if (hasWindowTerminal && canOpenSessionTerminal) {
      actions.push({ id: "resume-external", label: terminalLabel, icon: TerminalIcon, shortcut: "", run: handleOpenTerminal });
    }
    actions.push(...linkActions);
    return actions;
  });

  function openActionList() {
    stepsOpen = false;
    reviewFilesOpen = false;
    isActionListOpen = true;
  }

  function closeActionList(restoreFocus = true) {
    isActionListOpen = false;
    if (restoreFocus) requestInputFocus({ tabId });
  }

  function isVisibleRow() {
    return !!rootEl && !rootEl.closest(".mode-hidden");
  }

  useKeybinding(
    "global.fork-tab",
    () => handleFork(),
    { enabled: () => tabId === session.focusedChatTabId && isVisibleRow() },
  );
  useKeybinding("global.continue-worktree", () => handleContinueWorktree("keybinding"), {
    enabled: () => tabId === session.focusedChatTabId && isVisibleRow() && showContinueWorktree,
  });
  useKeybinding(
    "orb.toggle",
    () => (isActionListOpen ? closeActionList() : openActionList()),
    { enabled: () => tabId === session.focusedChatTabId && isVisibleRow() },
  );
  useKeybinding("orb.open-terminal", () => handleOpenTerminal(), {
    enabled: () =>
      tabId === session.focusedChatTabId && canOpenSessionTerminal && isVisibleRow(),
  });
  useKeybinding("orb.pin", () => handleTogglePin(), {
    enabled: () => tabId === session.focusedChatTabId && canPin && isVisibleRow(),
  });
</script>

<div
  bind:this={rootEl}
  class="session-action-root pointer-events-none absolute inset-x-4 top-0 bottom-0 z-[6] [contain:layout]"
  style="transform:translateY(calc(-1 * var(--solus-composer-height, 0px)))"
>
  <div class="relative mx-auto h-full max-w-(--solus-reading-max)">
    {#if sess && offersContinue}
      <RunOnPicker
        run={sess.run}
        requesterId={tabId}
        mode="continue"
        variant="menu"
        onRun={() => {}}
        onDismiss={() => requestInputFocus({ tabId })}
        anchor={continueAnchor}
        bind:open={() => isContinuePickerOpen, setContinuePickerOpen}
      />
    {/if}
    {#if isActionListOpen}
      <div class="pointer-events-auto absolute inset-x-0 bottom-0.5">
        <SessionActionList actions={listActions} onClose={closeActionList} />
      </div>
    {:else}
      <div
        class="pointer-events-auto absolute bottom-0.5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap text-workspace-chrome text-(--solus-text-tertiary)"
        style:max-width="calc(100% - {reservedWidth * 2}px - 1rem)"
        role="toolbar"
        aria-label="Session actions"
      >
        {#if jumpToEndAction}
          {@render actionButton(jumpToEndAction)}
        {/if}
        {#if hasProgress}
          <SessionProgressButton
            progress={progress!}
            {isRunning}
            {progressAllDone}
            {progressFraction}
            {progressHeader}
            bind:stepsOpen
          />
        {/if}

        {#each rowActions as action (action.id)}
          {@render actionButton(action)}
        {/each}
        {#if showOpenFiles}
          <Popover.Root
            bind:open={reviewFilesOpen}
            onOpenChange={(open) => {
              if (!open && !windowPanes?.active) requestInputFocus();
            }}
          >
            <Popover.Content
              class="files-pop progress-popover p-0"
              customAnchor="#{filesAnchorId}"
              side="top"
              sideOffset={11}
              role="dialog"
              aria-label="Changed files"
            >
              <DiffSummaryCard
                {tabId}
                changedFiles={sessionChangedFiles}
                onOpenDiff={(filePath, repositoryPath) => {
                  if (repositoryPath) session.showRepositoryDiff(tabId, repositoryPath, { kind: "session" });
                  else session.showDiff(tabId, { kind: "session" }, filePath);
                  reviewFilesOpen = false;
                }}
                onOpenFile={(filePath) => {
                  session.openFileInFiles({ path: filePath }, tabId);
                  reviewFilesOpen = false;
                }}
                embedded
              />
            </Popover.Content>
          </Popover.Root>
        {/if}
      </div>
      {#if showLinks}
        <div
          bind:clientWidth={linksWidth}
          class="pointer-events-auto absolute right-0 bottom-0.5 flex h-7 items-center gap-3 px-2 text-workspace-chrome @max-[52rem]/pane:[&_[data-chip-label]]:hidden @max-[36rem]/pane:hidden"
          role="group"
          aria-label="Linked pull requests and issues"
          data-testid="session-link-chips"
        >
          {#if prChip}
            <PrChip
              serverId={linkServerId}
              chip={prChip}
              choices={prChoices}
              onOpen={openPullRequest}
              onWarm={(choice) => session.prReview.warmPullRequest(prOpenTarget(choice), { serverId: linkServerId })}
              onUnlink={unlinkPullRequest}
              onCloseAutoFocus={focusComposerOnMenuClose}
              side="top"
            />
          {/if}
          {#if linkedIssue}
            <IssueChip
              linked={linkedIssue}
              issuesOf={() => linkedIssues}
              onOpen={openIssue}
              onUnlink={canUnlinkIssue ? (issue) => void unlinkIssue(issue) : undefined}
              onCloseAutoFocus={focusComposerOnMenuClose}
              side="top"
            />
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

{#snippet actionButton(action: SessionAction)}
  <SessionActionButton
    {action}
    id={action.id === "files" ? filesAnchorId : undefined}
    opensDialog={action.id === "files" || action.id === "prompt-stash" || action.id === "continue-on-host"}
    expanded={action.id === "files" ? reviewFilesOpen : undefined}
    pressed={action.id === "pin" ? isPinned : undefined}
  />
{/snippet}
