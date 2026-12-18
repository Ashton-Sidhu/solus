<script lang="ts">
  import {
    GitBranch as GitBranchIcon,
    GitFork as GitForkIcon,
    LoaderCircle as LoaderIcon,
  } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import {
    getWorkspaceContext,
    getSessionEnvironmentStore,
    serversStore,
  } from "../../contexts";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { projectItemIdOf } from "../../contexts/projects/project-items";
  import { memberAt, membersOnHost } from "../../contexts/projects/host-members";
  import { hasSessionStarted } from "../../lib/sessionUtils";
  import { projectDirLabel } from "../../lib/paths";
  import { isChat } from "@solus/contracts/chat";
  import { homeGitDetails, worktreeDisplayName } from "../../lib/git-context";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type {
    RunConfig,
    RunLocation,
    TaskTarget,
    WorktreeEntry,
  } from "@solus/contracts/types";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import type { ProjectRef } from "../../contexts";
  import { requestOpenProject } from "../servers/lib/open-project-flow";
  import { worktreeBlockedReason } from "../servers/run-on";
  import {
    aimRunAtCheckout,
    aimRunAtProject,
    projectDecisions,
    type ProjectSelection,
  } from "./lib/project-selection";
  import { useProjectStart } from "./lib/project-start.svelte";
  import { worktreeRepositoryChoice } from "./lib/worktree-repositories";
  import GitDropdown from "../GitDropdown.svelte";
  import RunOnPicker from "../servers/RunOnPicker.svelte";
  import { Button } from "../ui/button";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import ProjectChip from "./ProjectChip.svelte";

  import {
    shouldResetTaskForProjectChange,
    type TaskProjectScope,
  } from "./lib/task-project-scope";
  import { checkoutGit, checkoutPlace, chooseStart, chooseWorktreeRepositories, cloneBaseBranch, projectIdOf, isDispatch, pendingClone, projectHome, projectRoot, runHost, startsWorktree, workingPlace, worktreeBaseBranch, worktreeRepositories, runDirectoryName, homeHost, checkoutHost } from "../../contexts/workspace/run-location";
  interface Props {
    active: boolean;
    sourceId?: string;
    paneId?: string;
    projectPickerOpen?: boolean;
    projectPickerAnchor?: HTMLElement | null;
  }
  let {
    active,
    sourceId,
    paneId,
    projectPickerOpen = $bindable(false),
    projectPickerAnchor = null,
  }: Props = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();
  const isPinned = $derived(sourceId !== undefined);
  const source = $derived(sourceId ?? session.activeTabId);
  const sess = $derived(session.sessionFor(source));
  const draft = $derived(session.drafts.sessionDrafts.get(source));
  const run = $derived(session.runFor(source));
  const focusTarget = $derived(sess ? { tabId: source } : undefined);

  const projectDir = $derived(runDirectoryName(run ?? session.defaultRunConfig));
  const projectPath = $derived(projectHome(run ?? session.defaultRunConfig)?.path ?? projectDir);
  let previousTaskProjectScope: TaskProjectScope | null = null;
  $effect(() => {
    const nextScope = { sourceId: source, workingDirectory: projectPath };
    const shouldReset = shouldResetTaskForProjectChange(
      previousTaskProjectScope,
      nextScope,
    );
    previousTaskProjectScope = nextScope;
    if (shouldReset) selectTask({ kind: "none" });
  });
  const env = $derived(environmentStore.environmentFor(run));
  const defaultGitContext = $derived(run ? null : env.checkout);
  const gitHome = $derived(
    homeGitDetails(projectDir, checkoutGit(run), defaultGitContext),
  );
  const projectLabel = $derived(projectDirLabel(projectPath));

  const hasGitRepository = $derived(!!env.checkout || !!env.repoRoot);

  const projectId = $derived(projectIdOf(run));
  const runningSetUp = $derived.by(() => {
    if (!projectId) return null;
    const progress = projectsStore.setUpProgressOf(projectItemIdOf(projectsStore.projectOf(projectId) ?? { id: projectId }));
    return progress?.isRunning && progress.cloneNames.length > 0 ? progress : null;
  });
  useProjectStart({
    get sourceId() { return source; },
    get run() { return run; },
    get isStarted() { return !!sess && hasSessionStarted(sess); },
    store: projectsStore,
    decisions: projectDecisions,
    applyLocation: (next) => applyLocation(next),
    get needsBaseBranch() { return active && isPlainFolder && startsNewWorktree && !newWorktreeBase; },
    openStartControl: () => { gitInitialView = "worktrees"; gitOpen = true; },
  });
  const worktreeForced = $derived(isDispatch(run) && startsWorktree(run));
  const startsNewWorktree = $derived(env.pending || worktreeForced);
  const pendingDispatch = $derived(pendingClone(run));
  const gitServerId = $derived(checkoutHost(run ?? session.defaultRunConfig));
  const newWorktreeBase = $derived(worktreeBaseBranch(run));

  const workingFolder = $derived(gitHome.projectRoot ?? projectDir);
  const projectMemberFolders = $derived(
    projectId ? membersOnHost(projectsStore.membersOf(projectId), gitServerId).members : [],
  );
  const isPlainFolder = $derived(
    !hasGitRepository && !pendingDispatch && memberAt(projectMemberFolders, workingFolder)?.state === "plain",
  );
  const repositoryChoice = $derived(
    projectId && !pendingDispatch
      ? worktreeRepositoryChoice(projectMemberFolders, workingFolder, worktreeRepositories(run))
      : null,
  );
  const showsStartControl = $derived(hasGitRepository || isPlainFolder);

  const selectedDispatchWorktree = $derived(
    pendingDispatch?.start.kind === "worktree" ? pendingDispatch.start : null,
  );
  const selectedDispatchBaseBranch = $derived(cloneBaseBranch(run));
  const dispatchCheckoutBranch = $derived(env.targetBranch ?? "Default branch");
  const displayBranch = $derived(
    selectedDispatchWorktree?.branch ??
      selectedDispatchBaseBranch ??
      (pendingDispatch
        ? startsWorktree(run)
          ? "New worktree"
          : dispatchCheckoutBranch
        : isPlainFolder && !env.pending
          ? "This folder"
          : (env.branch ?? env.name)),
  );
  const branchLabel = $derived(
    pendingDispatch ? displayBranch : env.pending ? env.name : displayBranch,
  );
  const displayBranchLabel = $derived(
    selectedDispatchWorktree || env.isolated
      ? worktreeDisplayName(branchLabel)
      : branchLabel,
  );
  const branchTooltip = $derived(
    selectedDispatchWorktree
      ? `Works in ${worktreeDisplayName(selectedDispatchWorktree.branch)} on the selected host`
      : selectedDispatchBaseBranch
        ? `Works on ${selectedDispatchBaseBranch} on the selected host`
        : pendingDispatch
          ? startsWorktree(run)
            ? "Creates a new worktree on the selected host"
            : `Works on ${env.targetBranch ?? "the default branch"} on the selected host`
          : isPlainFolder
            ? startsNewWorktree
              ? newWorktreeBase
                ? `Starts in a task folder, with worktrees from ${newWorktreeBase}`
                : "Name a base branch for the new worktree"
              : "Working in this folder directly"
          : startsNewWorktree
            ? `Branches into its own worktree from ${gitHome.baseBranch}`
            : `Working in ${displayBranch} directly`,
  );

  const worktreePath = $derived(
    checkoutGit(run)?.worktreePath ?? defaultGitContext?.worktreePath ?? null,
  );
  const gitStatusCwd = $derived(worktreePath ?? projectDir);
  const git = $derived(environmentStore.statusFor(gitServerId, gitStatusCwd));
  const worktrees = $derived(
    environmentStore.refsFor(gitServerId, gitHome.projectRoot ?? env.repoRoot).worktrees,
  );

  let gitOpen = $state(false);
  let branchTooltipOpen = $state(false);
  let gitInitialView: "worktrees" | "branches" = $state("branches");
  let gitTriggerEl: HTMLButtonElement | null = $state(null);

  $effect(() => {
    if (isPinned) return;
    const handler = (event: Event) => {
      if (!active || !showsStartControl) return;
      if (gitOpen) {
        gitOpen = false;
      } else {
        branchTooltipOpen = false;
        const detail: { view?: "worktrees" | "branches" } | undefined =
          event instanceof CustomEvent ? event.detail : undefined;
        gitInitialView = detail?.view === "branches" ? "branches" : "worktrees";
        gitOpen = true;
      }
    };
    window.addEventListener("solus:toggle-git-dropdown", handler);
    return () =>
      window.removeEventListener("solus:toggle-git-dropdown", handler);
  });

  $effect(() => {
    if (!showsStartControl) gitOpen = false;
  });

  const inChat = $derived(isChat(gitHome.projectRoot ?? projectDir));
  let addProjectAnchor = $state<HTMLElement | null>(null);
  $effect(() => {
    const handler = (event: Event) => {
      const detail: { sourceId?: string; anchor?: HTMLElement } | undefined =
        event instanceof CustomEvent ? event.detail : undefined;
      if (!detail?.anchor || detail.sourceId !== source) return;
      addProjectAnchor = detail.anchor;
      projectPickerOpen = true;
    };
    window.addEventListener("solus:add-project", handler);
    return () => window.removeEventListener("solus:add-project", handler);
  });

  function toggleBranchPicker() {
    gitInitialView = pendingDispatch ? "worktrees" : "branches";
    gitOpen = !gitOpen;
    if (gitOpen) branchTooltipOpen = false;
  }

  function getBranchTooltipOpen() {
    return branchTooltipOpen && !gitOpen;
  }

  function setBranchTooltipOpen(next: boolean) {
    branchTooltipOpen = next && !gitOpen;
  }

  async function selectBranch(branch: string, options?: { create?: boolean }) {
    if (!source) return;
    if (pendingDispatch) return;
    const entry = worktrees.find((worktree) => worktree.branch === branch);
    if (entry) {
      await selectWorktree(entry);
      return;
    }
    const ok = await session.switchToBranch(branch, source, "click", options);
    if (!ok) {
      requestInputFocus(focusTarget);
      return;
    }
    settleOnDestination();
  }

  async function selectWorktree(worktree: WorktreeEntry) {
    if (pendingDispatch) {
      session.config.setDispatchWorktree(worktree, source);
      requestInputFocus(focusTarget);
      return;
    }
    if (run && (gitHome.projectRoot ?? env.repoRoot)) {
      applyLocation(
        chooseStart(run.location, {
          kind: "worktree",
          path: worktree.path,
          branch: worktree.branch,
          targetBranch: env.targetBranch,
        }),
      );
    } else {
      await session.switchToWorktree(worktree.path, source);
    }
    settleOnDestination();
  }

  function selectNewDispatchWorktree(baseBranch?: string) {
    if (baseBranch) session.config.setDispatchBaseBranch(baseBranch, source);
    else session.config.setDispatchWorktree(null, source);
    requestInputFocus(focusTarget);
  }

  const projectHost = $derived.by(() => {
    const current = run ?? session.defaultRunConfig;
    return projectRoot(current) ? homeHost(current) : runHost(current);
  });

  function selectFolder(checkout: ProjectRef) {
    void aimRunAtCheckout(session, environmentStore, source, checkout).then(
      () => requestInputFocus(focusTarget),
      () => {},
    );
  }

  function selectStartIn(worktree: boolean) {
    const current = run ?? session.defaultRunConfig;
    if (startsWorktree(current) !== worktree) {
      applyLocation(chooseStart(current.location, worktree ? { kind: "new-worktree" } : { kind: "checkout" }));
    }
    if (!(worktree && isPlainFolder)) requestInputFocus(focusTarget);
  }

  function selectProject(selection: ProjectSelection) {
    void aimRunAtProject(session, environmentStore, source, selection).then(
      () => requestInputFocus(focusTarget),
      () => {},
    );
  }

  function chooseRepositories(paths: string[]) {
    const current = run ?? session.defaultRunConfig;
    applyLocation(chooseWorktreeRepositories(current.location, paths));
  }

  function chooseBaseBranch(branch: string) {
    const current = run ?? session.defaultRunConfig;
    applyLocation(chooseStart(current.location, { kind: "new-worktree", baseBranch: branch }));
  }

  function chooseFolderOn(serverId: string) {
    requestOpenProject({ tabId: source, serverId, movesSource: true });
  }

  function browseProjects() {
    requestOpenProject({ tabId: source, serverId: projectHost, movesSource: true });
  }

  function newProject() {
    requestOpenProject({ tabId: source, serverId: runHost(run ?? session.defaultRunConfig), source: "new", movesSource: true });
  }

  function selectTask(next: TaskTarget) {
    const target = sess ?? draft;
    if (target) target.task = next;
  }

  function applyRun(next: RunConfig) {
    if (sess) sess.run = next;
    else draft?.applyRun(next);
  }

  function applyLocation(next: RunLocation) {
    if (sess) sess.run.location = next;
    else draft?.moveTo(next);
  }

  function settleOnDestination() {
    const place = workingPlace(session.runFor(source) ?? session.defaultRunConfig);
    if (place?.path) void environmentStore.refresh(place.serverId, place.path, { force: true });
    requestInputFocus(focusTarget);
  }
</script>



{#snippet projectChip()}
  <ProjectChip
    run={run ?? session.defaultRunConfig}
    projectDir={projectPath}
    label={projectLabel}
    onSelect={selectFolder}
    onSelectProject={selectProject}
    onBrowse={browseProjects}
    onNewProject={newProject}
    onDismiss={() => {
      addProjectAnchor = null;
      requestInputFocus(focusTarget);
    }}
    anchor={addProjectAnchor ?? projectPickerAnchor}
    anchorSide={addProjectAnchor ? "top" : "bottom"}
    bind:open={projectPickerOpen}
  />
{/snippet}

{#if inChat}
  <div class="hidden">{@render projectChip()}</div>
{/if}
<div
  data-composer-project-row={inChat ? undefined : ""}
  class="@container/composer flex min-h-[calc(var(--text-workspace-chrome--line-height)+1rem)] items-center gap-1.5 px-3.5 pt-2"
>
{#if !inChat}
  {@render projectChip()}

  {#if draft}
    <RunOnPicker
      run={run ?? session.defaultRunConfig}
      requesterId={source}
      onRun={applyRun}
      onChooseFolder={chooseFolderOn}
      onDismiss={() => requestInputFocus(focusTarget)}
      variant="header"
      {paneId}
    />
  {/if}

  {#if showsStartControl}
    <TooltipUI.Root
      bind:open={getBranchTooltipOpen, setBranchTooltipOpen}
      disabled={gitOpen}
    >
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <Button
            {...mergeProps(tooltipProps, { onclick: toggleBranchPicker })}
            bind:ref={gitTriggerEl}
            variant="ghost"
            aria-haspopup="menu"
            aria-expanded={gitOpen}
            class="group relative h-auto min-w-0 shrink gap-1.5 rounded-lg px-2 py-1 text-workspace-chrome font-normal transition-[background-color,color,scale] duration-[var(--duration-quick)] ease-(--ease-premium) active:scale-[0.96] focus-visible:outline-none focus-visible:ring-0 after:absolute after:left-0 after:top-1/2 after:h-10 after:w-full after:-translate-y-1/2 after:content-[''] {gitOpen
              ? 'bg-(--solus-surface-hover) text-(--solus-text-primary)'
              : 'text-(--solus-text-tertiary) hover:bg-[color-mix(in_srgb,var(--solus-surface-hover)_60%,transparent)] hover:text-(--solus-text-secondary) focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-secondary)'}"
            style="max-width:12rem"
          >
            {#if pendingDispatch}
              <GitForkIcon
                size={14}
                class="shrink-0 text-(--solus-text-tertiary) transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {gitOpen
                  ? 'opacity-100'
                  : 'opacity-70'}"
              />
            {:else}
              <GitBranchIcon
                size={14}
                class="shrink-0 text-(--solus-text-tertiary) transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100 {gitOpen
                  ? 'opacity-100'
                  : 'opacity-70'}"
              />
            {/if}
            <MiddleTruncate value={displayBranchLabel} showTitle={false} />
          </Button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={branchTooltip} />
    </TooltipUI.Root>
  {/if}

  {#if runningSetUp}
    <span class="ml-auto flex min-w-0 items-center gap-1.5 px-2 text-chrome-dense text-(--solus-text-tertiary)" role="status" title={runningSetUp.cloneNames.join(", ")}>
      <LoaderIcon size={12} class="shrink-0 animate-spin motion-reduce:animate-none" />
      <span class="truncate">Cloning {runningSetUp.cloneNames.length === 1 ? runningSetUp.cloneNames[0] : `${runningSetUp.cloneNames.length} folders`}</span>
    </span>
  {/if}
{/if}
</div>

{#if showsStartControl}
  <GitDropdown
    bind:open={gitOpen}
    side="top"
    initialView={gitInitialView}
    triggerEl={gitTriggerEl}
    {displayBranch}
    selectedBranch={selectedDispatchWorktree?.branch ??
      selectedDispatchBaseBranch ??
      newWorktreeBase ??
      displayBranch}
    workingDirectory={gitStatusCwd}
    {run}
    onSelectBranch={selectBranch}
    onSelectWorktree={selectWorktree}
    onSelectNewWorktree={selectNewDispatchWorktree}
    {startsNewWorktree}
    worktreeBlockedNote={isPlainFolder ? null : worktreeBlockedReason(gitHome.canToggleWorktree)}
    onSelectStartIn={selectStartIn}
    worktreeRepositories={repositoryChoice}
    onChooseWorktreeRepositories={chooseRepositories}
    plainFolder={isPlainFolder ? { baseBranch: newWorktreeBase } : null}
    onChooseBaseBranch={chooseBaseBranch}
    onDismiss={() => requestInputFocus(focusTarget)}
  />
{/if}
