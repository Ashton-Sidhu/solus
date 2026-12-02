<script lang="ts">
  import {
    ChevronDown as CaretDownIcon,
    GitBranch as GitBranchIcon,
    GitFork as GitForkIcon,
  } from "@lucide/svelte";
  import {
    getSessionEnvironmentStore,
    getWorkspaceContext,
    hosts,
  } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { worktreeDisplayName } from "../../lib/git-context";
  import { copyText, toasts } from "../../lib/toasts";
  import GitDropdown from "../GitDropdown.svelte";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import {
    worktreeProjectRoot,
    type WorktreeEntry,
  } from "@solus/contracts/types";
  import { checkoutHost, checkoutPlace, chooseStart, cloneBaseBranch, pendingClone, runHost, startsWorktree, workingPlace, worktreeBaseBranch } from "../../contexts/workspace/run-location";
  import type { SessionFolderPlace } from "../../contexts/git/session-environment.store.svelte";
  import { sameHostPath } from "@solus/contracts/host-path";
  import { checkoutFolderBranch, TASK_FOLDER_BRANCH_NOTE } from "./lib/repository-actions";

  interface Props {
    /** The tab or draft whose run this row describes — see `ProjectPanel`. */
    sourceId: string;
    /** A session folder that this row describes, in place of the working
     *  directory of the run. Its branch changes in place: the session does
     *  not move (docs/plans/codebases.md §8). */
    folder?: SessionFolderPlace | null;
  }
  let { sourceId, folder = null }: Props = $props();

  let branchPickerOpen = $state(false);
  let branchTriggerEl: HTMLButtonElement | null = $state(null);

  const environmentStore = getSessionEnvironmentStore();
  const session = getWorkspaceContext();
  const sectionRun = $derived(session.runFor(sourceId));
  // One branch name covers each worktree of a task folder, so such a worktree keeps its branch.
  const isTaskFolderWorktree = $derived(!!folder && !sameHostPath(folder.path, folder.repositoryPath));
  const canSwitch = $derived(!isTaskFolderWorktree && (hosts.get(runHost(sectionRun))?.me.may("host.git.write") ?? true));
  const env = $derived(environmentStore.environmentIn(sectionRun, folder));
  const status = $derived(env.status);
  const currentBranch = $derived(
    status === undefined ? env.branch : (status?.branch ?? null),
  );
  const pendingDispatch = $derived(folder ? null : pendingClone(sectionRun));
  const selectedDispatchWorktree = $derived(
    pendingDispatch?.start.kind === "worktree" ? pendingDispatch.start : null,
  );
  const selectedDispatchBaseBranch = $derived(cloneBaseBranch(sectionRun));
  const isWorktree = $derived(env.isolated);
  // A dispatch in the target host's checkout works on the default branch.
  const dispatchStartLabel = $derived(startsWorktree(sectionRun) ? "New worktree" : (env.targetBranch ?? "Default branch"));
  const displayedBranch = $derived.by(() => {
    const branch = selectedDispatchWorktree?.branch ?? selectedDispatchBaseBranch ??
      (pendingDispatch ? dispatchStartLabel : env.pending ? env.name : (currentBranch ?? "detached HEAD"));
    return selectedDispatchWorktree || isWorktree ? worktreeDisplayName(branch) : branch;
  });
  const copyableBranch = $derived(
    selectedDispatchWorktree?.branch ??
      selectedDispatchBaseBranch ??
      (pendingDispatch ? null : currentBranch),
  );
  const branchRepoRoot = $derived(
    folder?.repositoryPath ??
    env.checkout?.repoRoot ??
      checkoutPlace(sectionRun)?.path ??
      status?.repoRoot ??
      (env.cwd ? worktreeProjectRoot(env.cwd) : null),
  );
  const worktrees = $derived(
    environmentStore.refsFor(sectionRun ? checkoutHost(sectionRun) : session.fallbackServerId, branchRepoRoot).worktrees,
  );

  // Both pickers edit a pre-flight destination. A panel on a session first
  // opens a draft from that source, preserving its project and host.
  function destinationDraft() {
    return session.drafts.sessionDrafts.get(sourceId) ??
      session.drafts.openSessionDraft({ sourceId });
  }

  async function selectBranch(branch: string, options?: { create?: boolean }) {
    if (pendingDispatch) return;
    if (folder) {
      await switchFolderBranch(folder, branch, options);
      return;
    }
    const entry = worktrees.find((worktree) => worktree.branch === branch);
    if (entry) {
      selectWorktree(entry);
      return;
    }
    const draft = destinationDraft();
    const ok = await session.switchToBranch(branch, draft.id, "click", options);
    if (ok) settleOnDestination(draft.id);
    else requestInputFocus();
  }

  /** Check out a branch in a session folder. The host tells each session that
   *  has the folder; nothing is written to the run of this tab. */
  async function switchFolderBranch(target: SessionFolderPlace, branch: string, options?: { create?: boolean }) {
    const serverId = runHost(sectionRun);
    const error = await checkoutFolderBranch(
      session.apiFor(sourceId),
      session.ctxForEnvironment(target.path, env.checkout, sourceId),
      branch,
      options,
    );
    if (error) toasts.error("Couldn't switch branch", { description: error });
    else if (serverId) void environmentStore.refresh(serverId, target.path, { force: true, details: true });
    requestInputFocus();
  }

  function selectWorktree(worktree: WorktreeEntry) {
    // A session folder is one place: a branch that a different worktree has stays there.
    if (folder) {
      toasts.info(`${worktree.branch} is checked out in a different worktree`);
      requestInputFocus();
      return;
    }
    const targetBranch = env.targetBranch;
    const draft = destinationDraft();
    if (pendingDispatch) {
      session.config.setDispatchWorktree(worktree, draft.id);
      requestInputFocus();
      return;
    }
    draft.moveTo(chooseStart(draft.run.location, {
      kind: "worktree",
      path: worktree.path,
      branch: worktree.branch,
      targetBranch,
    }));
    settleOnDestination(draft.id);
  }

  function selectNewDispatchWorktree(baseBranch?: string) {
    const draft = destinationDraft();
    if (baseBranch) session.config.setDispatchBaseBranch(baseBranch, draft.id);
    else session.config.setDispatchWorktree(null, draft.id);
    requestInputFocus();
  }

  async function copyBranchName() {
    if (!copyableBranch) return;
    await copyText(copyableBranch);
    toasts.success("Branch name copied");
    requestInputFocus();
  }

  function settleOnDestination(draftId: string) {
    const place = workingPlace(session.runFor(draftId) ?? session.defaultRunConfig);
    if (place?.path) void environmentStore.refresh(place.serverId, place.path, { force: true });
    requestInputFocus();
  }
</script>

{#if env.branch && status}
  <!-- Split row in the Git rows' language: the branch name copies, the caret
       switches branch or worktree. -->
  <div class="split-row">
    <button
      class="branch-row"
      type="button"
      title={copyableBranch ? `Copy branch name: ${copyableBranch}` : undefined}
      disabled={!copyableBranch}
      onclick={copyBranchName}
    >
      <span class="branch-row-icon"
        >{#if isWorktree || env.pending || pendingDispatch}<GitForkIcon
            size={16}
          />{:else}<GitBranchIcon size={16} />{/if}</span
      >
      <MiddleTruncate value={displayedBranch} class="flex-1" />
    </button>
    <button
      bind:this={branchTriggerEl}
      class="split-caret"
      class:is-open={branchPickerOpen}
      type="button"
      aria-label={pendingDispatch ? "Select a remote worktree" : folder ? "Switch branch" : "Switch branch or worktree"}
      title={isTaskFolderWorktree ? TASK_FOLDER_BRANCH_NOTE : pendingDispatch ? "Select a remote worktree" : folder ? "Switch branch" : "Switch branch or worktree"}
      disabled={!currentBranch || !canSwitch}
      onclick={() => (branchPickerOpen = !branchPickerOpen)}
    >
      <CaretDownIcon size={11} />
    </button>
  </div>
  {#if currentBranch && branchRepoRoot}
    <GitDropdown
      bind:open={branchPickerOpen}
      side="bottom"
      matchTriggerWidth
      triggerEl={branchTriggerEl?.parentElement ?? branchTriggerEl}
      displayBranch={selectedDispatchWorktree?.branch ?? selectedDispatchBaseBranch ?? (pendingDispatch ? dispatchStartLabel : currentBranch)}
      selectedBranch={selectedDispatchWorktree?.branch ?? selectedDispatchBaseBranch ?? (folder ? null : worktreeBaseBranch(sectionRun)) ?? currentBranch}
      workingDirectory={branchRepoRoot}
      run={sectionRun}
      onSelectBranch={selectBranch}
      onSelectWorktree={selectWorktree}
      onSelectNewWorktree={selectNewDispatchWorktree}
    />
  {/if}
{/if}

<style>
  /* Mirrors MenuRow, so the branch reads as the first of the Git rows. */
  .branch-row {
    min-width: 0;
    flex: 1;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
    padding: 0.3125rem 0.5rem;
    border: none;
    border-radius: 0.4375rem;
    background: transparent;
    color: var(--solus-text-secondary);
    font-size: inherit;
    font-weight: 400;
    text-align: left;
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .branch-row:hover:not(:disabled) {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .branch-row:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }
  .branch-row:disabled {
    cursor: default;
  }
  .branch-row-icon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--solus-text-secondary);
    transition: color 0.15s ease;
  }
  .branch-row:hover:not(:disabled) .branch-row-icon {
    color: var(--solus-text-primary);
  }
  .split-row {
    display: flex;
    align-items: stretch;
    gap: 0.0625rem;
  }
  .split-caret {
    flex-shrink: 0;
    width: 1.625rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 0.4375rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .split-caret:hover,
  .split-caret.is-open {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .split-caret:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }
  .split-caret:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .split-caret:disabled:hover {
    background: transparent;
    color: var(--solus-text-tertiary);
  }
</style>
