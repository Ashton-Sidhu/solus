<script lang="ts">
  import { FolderOpen as FolderOpenIcon, GitBranch as GitBranchIcon, GitFork as GitForkIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import {
    getWorkspaceContext,
    getStatusBarContext,
    getSessionEnvironmentStore,
  } from "../../contexts";
  import { displayDirName } from "../../lib/paths";
  import { isChat } from "@solus/contracts/chat";
  import { worktreeDisplayName } from "../../lib/git-context";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type { WorktreeEntry } from "@solus/contracts/types";
  import GitDropdown from "../GitDropdown.svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { MiddleTruncate } from "@solus/workspace-ui/components/ui/middle-truncate";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { checkoutGit, checkoutPlace, cloneBaseBranch, pendingClone, startsWorktree, workingPlace, worktreeBaseBranch, runDirectoryName, checkoutHost } from "../../contexts/workspace/run-location";

  interface Props {
    active: boolean;
    showDestination?: boolean;
    showDirIcon?: boolean;
    sourceId?: string;
    isPrimary?: boolean;
    trailingActions?: Snippet;
  }
  let { active, showDestination = true, showDirIcon = true, sourceId, isPrimary = false, trailingActions }: Props = $props();

  const session = getWorkspaceContext();
  const statusBar = getStatusBarContext();
  const environmentStore = getSessionEnvironmentStore();
  const isPinned = $derived(!isPrimary);
  const source = $derived(sourceId ?? "");
  const sess = $derived(session.sessionFor(source));
  const run = $derived(session.runFor(source));
  const ctx = $derived(statusBar.ctxForRun(run));
  const focusTarget = $derived(sess ? { tabId: source } : undefined);
  const isBusy = $derived(
    sess?.status === "running" || sess?.status === "connecting",
  );
  const displayDir = $derived(displayDirName(ctx.workingDirectory));
  const dirTooltip = $derived(isChat(ctx.workingDirectory) ? displayDir : ctx.workingDirectory);
  const projectDir = $derived(runDirectoryName(run ?? session.defaultRunConfig));
  const defaultGitContext = $derived(session.tabCtx.gitContext);
  const worktreePath = $derived(checkoutGit(run)?.worktreePath ?? defaultGitContext?.worktreePath ?? null);
  const gitStatusCwd = $derived(worktreePath ?? projectDir);
  const gitServerId = $derived(checkoutHost(run ?? session.defaultRunConfig));
  const git = $derived(environmentStore.statusFor(gitServerId, gitStatusCwd));

  const newWorktreeBase = $derived(worktreeBaseBranch(run));
  const env = $derived(environmentStore.environmentFor(run));
  const worktrees = $derived(
    environmentStore.refsFor(gitServerId, env.repoRoot ?? git?.repoRoot).worktrees,
  );
  const worktreeModePending = $derived(env.pending);
  const creatingWorktree = $derived(session.ui.isContinuingInWorktree(source));
  const pendingDispatch = $derived(pendingClone(run));
  const selectedDispatchWorktree = $derived(
    pendingDispatch?.start.kind === "worktree" ? pendingDispatch.start : null,
  );
  const selectedDispatchBaseBranch = $derived(cloneBaseBranch(run));
  const displayBranch = $derived(
    selectedDispatchWorktree?.branch ?? selectedDispatchBaseBranch ?? (pendingDispatch
      ? startsWorktree(run) ? "New worktree" : (env.targetBranch ?? "Default branch")
      : creatingWorktree
      ? "Creating worktree"
      : worktreeModePending
        ? env.name
        : git === undefined
          ? env.branch
          : (git?.branch ?? null)),
  );
  const displayBranchLabel = $derived(
    selectedDispatchWorktree || env.isolated
      ? worktreeDisplayName(displayBranch ?? "")
      : displayBranch,
  );

  let gitOpen = $state(false);
  let gitInitialView: "worktrees" | "branches" = $state("branches");
  let gitTriggerEl: HTMLButtonElement | null = $state(null);
  const showBranch = $derived(showDestination);
  const showDirLabel = true;

  $effect(() => {
    if (isPinned) return;
    const handler = (event: Event) => {
      if (!active || !showDestination || !displayBranch) return;
      if (gitOpen) {
        gitOpen = false;
      } else {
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

  function handleChooseDirectory() {
    if (isBusy || isPinned) return;
    window.dispatchEvent(
      new CustomEvent("solus:open-project", { detail: { tabId: source } }),
    );
  }

  function toggleGitMenu() {
    if (!displayBranch) return;
    gitInitialView = pendingDispatch ? "worktrees" : "branches";
    gitOpen = !gitOpen;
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
    if (!source) return;
    if (pendingDispatch) {
      session.config.setDispatchWorktree(worktree, source);
      requestInputFocus(focusTarget);
      return;
    }
    await session.switchToWorktree(worktree.path, source);
    settleOnDestination();
  }

  function selectNewDispatchWorktree(baseBranch?: string) {
    if (!source) return;
    if (baseBranch) session.config.setDispatchBaseBranch(baseBranch, source);
    else session.config.setDispatchWorktree(null, source);
    requestInputFocus(focusTarget);
  }

  function settleOnDestination() {
    const place = workingPlace(session.runFor(source) ?? session.defaultRunConfig);
    if (place?.path) void environmentStore.refresh(place.serverId, place.path, { force: true });
    requestInputFocus(focusTarget);
  }

</script>

<div class="relative flex min-w-0 items-center gap-2 text-workspace-chrome">
  <div class="contents @max-[25rem]/composer:hidden">
  {#if showDestination}
    {@render projectInfo()}
  {/if}

  </div>
  {@render trailingActions?.()}
</div>

{#if showDestination && displayBranch}
  <GitDropdown
    bind:open={gitOpen}
    initialView={gitInitialView}
    triggerEl={gitTriggerEl}
    {displayBranch}
    selectedBranch={selectedDispatchWorktree?.branch ?? selectedDispatchBaseBranch ?? newWorktreeBase ?? displayBranch}
    workingDirectory={ctx.workingDirectory}
    {run}
    onSelectBranch={selectBranch}
    onSelectWorktree={selectWorktree}
    onSelectNewWorktree={selectNewDispatchWorktree}
  />
{/if}

{#snippet projectInfo()}
  <div
    class="flex min-w-0 items-center gap-2 overflow-hidden"
  >
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button {...tooltipProps}
      onclick={handleChooseDirectory}
      disabled={isBusy || isPinned}
      class="flex h-[1.875rem] shrink-0 items-center gap-1.5 rounded-lg border-[0.5px] border-(--solus-container-border) px-2.5 font-secondary text-workspace-chrome text-(--solus-text-secondary) transition-[background-color,opacity,scale] hover:bg-(--solus-surface-hover) active:scale-[0.96] focus-visible:bg-(--solus-accent-light) focus-visible:outline-none"
      style="max-width:240px;cursor:{isPinned ? 'default' : isBusy ? 'not-allowed' : 'pointer'};opacity:{isBusy ? 0.5 : 1}"
    >
      {#if showDirIcon}
        <FolderOpenIcon size={16} class="shrink-0 opacity-70" />
      {/if}
      {#if showDirLabel}
        <span class="truncate font-medium">{displayDir}</span>
      {/if}
    </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={isPinned
        ? dirTooltip
        : {
            label: "Change the project for this chat",
            shortcut: comboHint("global.select-project"),
          }} />
    </TooltipUI.Root>

    {#if showBranch && displayBranch}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <button {...tooltipProps}
        bind:this={gitTriggerEl}
        type="button"
        onclick={toggleGitMenu}
        aria-haspopup="menu"
        aria-expanded={gitOpen}
        class="flex h-[1.875rem] min-w-0 items-center gap-1.5 overflow-hidden rounded-lg border-[0.5px] border-(--solus-container-border) px-2.5 font-secondary text-workspace-chrome text-(--solus-text-secondary) transition-[background-color,scale] hover:bg-(--solus-surface-hover) active:scale-[0.96] focus-visible:bg-(--solus-accent-light) focus-visible:outline-none"
        style="max-width:16rem"
      >
        {#if pendingDispatch}
          <GitForkIcon size={16} class="shrink-0 opacity-70" />
        {:else}
          <GitBranchIcon size={16} class="shrink-0 opacity-70" />
        {/if}
        <MiddleTruncate value={displayBranchLabel ?? displayBranch} showTitle={false} class="font-medium" />
        {#if creatingWorktree || worktreeModePending}
          <GitForkIcon
            size={9}
            class={`flex-shrink-0 text-(--solus-accent) ${creatingWorktree ? "animate-spin" : ""}`}
          />
          <span class="flex-shrink-0 text-(--solus-accent)">Creating…</span>
        {/if}
      </button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={displayBranchLabel} />
      </TooltipUI.Root>
    {/if}

  </div>
{/snippet}
