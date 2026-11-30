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
  import { Button } from "../ui/button";
  import * as Popover from "../ui/popover";
  import * as Tooltip from "../ui/tooltip";
  import SessionProgressButton from "./SessionProgressButton.svelte";
  import SessionActionList from "./SessionActionList.svelte";
  import { openPromptStash, stashedPromptCount } from "../input/lib/prompt-stash.store.svelte";
  import { sessionComposerMode } from "../../contexts/sharing/resource-roles";
  import DiffSummaryCard from "../conversation/DiffSummaryCard.svelte";
  import { continueOnHostAnchor, type SessionAction } from "./lib/session-actions";
  import "./SessionActionRow.css";
  import { checkoutGit, runHost, workingPlace } from "../../contexts/workspace/run-location";
  import RunOnPicker from "../servers/RunOnPicker.svelte";
  import { isRunOnHostLocked } from "../servers/run-on";
  import { CONTINUE_ON_HOST_LABEL } from "../servers/lib/continue-on-host";

  let {
    tabId,
    paneId,
    leftReservedWidth = 0,
    isAwayFromEnd = false,
    onJumpToEnd,
  }: {
    tabId: string;
    /** The pane of this conversation; unset in the workspace's own column. */
    paneId?: string;
    /** Width the activity strip takes at the left; a pending fork's Run on chip steps aside for it. */
    leftReservedWidth?: number;
    /** The reader scrolled up from the end; the jump-to-end arrow shows. */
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
  // The repository can have unrelated uncommitted files. Do not mount an empty
  // session popover only because that broader repository count is non-zero.
  const showOpenFiles = $derived(
    showNativeDesktopActions && hasUncommittedChanges && hasSessionChanges,
  );
  const sessionServerId = $derived(runHost(sess?.run));
  const openState = $derived(workspaceOpenState(sessionServerId, { readTools: false }));
  const canOpenSessionTerminal = $derived(openState.canOpenTerminal || openState.canCopySshCommand);
  // Names the terminal that will actually open — the one already attached to
  // the shared tmux session, or the Settings fallback when none is.
  const terminalLabel = $derived.by(() => {
    if (openState.canCopySshCommand) return "Copy SSH command to resume session";
    const base = toolsStore.resolvedTerminal
      ? `Open session in ${toolsStore.resolvedTerminal.name}`
      : "Open session in terminal";
    return openState.isLocal ? base : `${base} (SSH)`;
  });
  const hasAgentSession = $derived(!!sess?.agentSessionId);
  const canPin = $derived(hasAgentSession && sidebarStore.canPinSession(sess?.id));
  // Forking mid-turn is allowed: the fork branches from the source's last
  // settled turn rather than the one still being written.
  const showContinueWorktree = $derived(
    hasAgentSession && !isRunning && !isCreatingWorktree && !checkoutGit(sess?.run)?.worktreePath,
  );
  const isPinned = $derived(
    sidebarStore.isPinned(sess?.id, runHost(sess?.run)),
  );

  // A pending fork has no session on any host yet: like a draft, its first
  // send needs a host, so it keeps Run on. A started session continues on
  // another host with the action below (docs/plans/continue-on-another-host.md
  // decision 1). Locked while a prompt waits, and for a person who may not
  // change the run of a shared session.
  const isRunOnLocked = $derived(
    isRunOnHostLocked(sess) ||
      (!!sess && sessionComposerMode(runHost(sess.run), sess.id) !== "prompt"),
  );
  // The activity strip takes the left corner while it shows. The picker also
  // steps away while the reader is scrolled up from the end: it is a choice
  // for the next turn, not for the history being read.
  const showRunOn = $derived(!!sess?.forked && leftReservedWidth === 0 && !isAwayFromEnd);
  // Mid-turn it stays open: the continuation waits for the turn to end.
  const offersContinue = $derived(session.continuations.offers(tabId));
  const continueBlockedReason = $derived(offersContinue ? session.continuations.blockedReason(tabId) : null);
  // The centered row keeps clear of whichever left-side item is wider.
  let runOnWidth = $state(0);
  const reservedWidth = $derived(Math.max(leftReservedWidth, showRunOn ? runOnWidth : 0));

  // ── Plan progress ──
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
  // The Run on picker in its continue mode opens from the host icon: from the icon itself,
  // and from the palette and the session menu, which name this tab in the store.
  const isContinuePickerOpen = $derived(session.continuations.pickerTabId === tabId);
  function setContinuePickerOpen(next: boolean): void {
    if (!next && isContinuePickerOpen) session.continuations.closePicker();
  }
  // The icon when it is on screen; the row, when the actions are folded into their list.
  const continueAnchor = $derived(isContinuePickerOpen ? continueOnHostAnchor(rootEl) : null);
  // The changed-files popover anchors to its row icon by id.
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

  // Only while the reader is scrolled up from the end. It leads the row, ahead
  // of the plan progress, so it is not among the row actions below.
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

  // Row order.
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
        shortcut: comboHint("conversation.open-files"),
        run: () => (reviewFilesOpen = true),
      });
    }
    if (canOpenSessionTerminal) {
      actions.push({
        id: "terminal",
        label: terminalLabel,
        icon: TerminalIcon,
        shortcut: openState.canOpenTerminal ? comboHint("orb.open-terminal") : "",
        run: handleOpenTerminal,
      });
    }
    if (hasAgentSession) {
      actions.push({
        id: "fork",
        label: "Fork session into a new tab",
        icon: GitForkIcon,
        shortcut: comboHint("global.fork-tab"),
        run: handleFork,
      });
    }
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
    if (hasAgentSession) {
      actions.push({
        id: "insights",
        label: "Open session in insights",
        icon: ActivityIcon,
        shortcut: "",
        run: openSessionInsights,
      });
    }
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

  const listActions = $derived(jumpToEndAction ? [jumpToEndAction, ...rowActions] : rowActions);

  function openActionList() {
    stepsOpen = false;
    reviewFilesOpen = false;
    isActionListOpen = true;
  }

  function closeActionList() {
    isActionListOpen = false;
    requestInputFocus();
  }

  function isVisibleRow() {
    return !!rootEl && !rootEl.closest(".mode-hidden");
  }

  useKeybinding(
    "global.fork-tab",
    () => {
      if (hasAgentSession) handleFork();
    },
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

<!-- The row belongs to the bar, not to the transcript, so it rides on the
     bar's live top edge and travels with a fold on the fold's own curve
     (ADR-0027). The row spans the bar's own width, so its left item lines up
     with the bar. `--solus-reading-max` holds a percentage, which resolves
     against the element that reads it: the inner box reads it inside the same
     1rem gutters as the dock around the bar, or the row would come out wider
     than the bar. -->
<div
  bind:this={rootEl}
  class="session-action-root pointer-events-none absolute inset-x-4 top-0 bottom-[var(--solus-composer-height,0px)] z-[6] [contain:layout]"
>
  <div class="relative mx-auto h-full max-w-(--solus-reading-max)">
    {#if sess && offersContinue}
      <!-- Continue on another host: the Run on picker's list of hosts, with no button of its own. -->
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
      <!-- A pending fork's Run on. The activity strip takes this corner while it
           shows. The picker also hides while the reader is scrolled up, and
           hides itself when there is no other host to run on. The button's
           edge sits on the bar's edge, and the label's baseline sits on the
           icons' bottom edge. -->
      {#if sess && showRunOn}
        <div
          bind:clientWidth={runOnWidth}
          class="pointer-events-auto absolute bottom-0 left-0 flex min-w-0 max-w-[calc(50%-1rem)] items-center"
        >
          <RunOnPicker
            run={sess.run}
            requesterId={tabId}
            locked={isRunOnLocked}
            onRun={(next) => session.runHosts.change(tabId, next.location)}
            onDismiss={() => requestInputFocus({ tabId })}
            variant="header"
            {paneId}
          />
        </div>
      {/if}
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
              if (!open) requestInputFocus();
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
    {/if}
  </div>
</div>

{#snippet actionButton(action: SessionAction)}
  <!-- The invisible ::after box widens the hit area across the gaps without
       changing how the button looks. -->
  <Tooltip.Root delayDuration={150} ignoreNonKeyboardFocus>
    <Tooltip.Trigger
      id={action.id === "files" ? filesAnchorId : undefined}
      onclick={() => {
        if (!action.disabledReason) action.run();
      }}
      aria-disabled={action.disabledReason ? true : undefined}
      aria-haspopup={action.id === "files" || action.id === "prompt-stash" || action.id === "continue-on-host" ? "dialog" : undefined}
      aria-expanded={action.id === "files" ? reviewFilesOpen : undefined}
      data-session-action={action.id}
      data-jump-to-end={action.id === "end" ? "" : undefined}
      aria-label={action.label}
      aria-pressed={action.id === "pin" ? isPinned : undefined}
    >
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="sm"
          class="relative h-7 rounded-full after:absolute after:-inset-x-0.5 after:-inset-y-2 after:content-[''] font-normal text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) aria-pressed:text-(--solus-accent) data-jump-to-end:border-[color:var(--solus-container-border)] data-jump-to-end:bg-[color:var(--solus-popover-bg)] data-jump-to-end:text-[color:var(--solus-text-primary)] [&_svg]:fill-transparent aria-pressed:[&_svg]:fill-current [&_svg]:size-4! w-7 px-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          <action.icon size={16} />
          {#if action.count !== undefined}
            <!-- A quiet count on the icon's corner: a muted pill, opaque so the
                 icon's stroke does not show through, and the button keeps its size. -->
            <span
              class="pointer-events-none absolute top-px right-0 h-3 min-w-3 rounded-full bg-[color-mix(in_oklch,var(--foreground)_10%,var(--background))] px-[3px] text-center text-[0.5625rem] leading-3 font-semibold tabular-nums text-(--solus-text-secondary)"
              aria-hidden="true"
            >{action.count > 9 ? "9+" : action.count}</span>
          {/if}
        </Button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content
      sideOffset={8}
      value={{ label: action.disabledReason ?? action.label, shortcut: action.disabledReason ? "" : action.shortcut }}
    />
  </Tooltip.Root>
{/snippet}
