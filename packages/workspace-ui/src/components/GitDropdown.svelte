<script lang="ts">
  import {
    Check as CheckIcon,
    GitBranch as GitBranchIcon,
    Plus as PlusIcon,
    LoaderCircle as SpinnerGapIcon,
    GitFork as TreeStructureIcon,
  } from "@lucide/svelte";
  import { getSessionEnvironmentStore, getWorkspaceContext } from "../contexts";
  import * as Popover from "./ui/popover";
  import * as Command from "./ui/command";
  import { MenuFooter, MenuSearch } from "./ui/menu";
  import { MiddleTruncate } from "./ui/middle-truncate";
  import { requestInputFocus } from "../lib/inputFocus";
  import { BRANCH_ROWS_SHOWN, branchesMatching, newBranchFromSearch, pickerBranches, worktreeDisplayName } from "../lib/git-context";
  import { threadTime } from "../lib/relative-time";
  import { matchesSearch } from "../lib/search-match";
  import {
    worktreeProjectRoot,
    type IpcContext,
    type RunConfig,
    type WorktreeEntry,
  } from "@solus/contracts/types";
  import { checkoutPlace, cloneBaseBranch, pendingClone } from "../contexts/workspace/run-location";
  import type { WorktreeRepositoryChoice } from "./input/lib/worktree-repositories";
  import WorktreeRepositoryRows from "./input/WorktreeRepositoryRows.svelte";

  type View = "worktrees" | "branches";

  interface Props {
    open: boolean;
    triggerEl: HTMLElement | null;
    displayBranch: string;
    selectedBranch: string | null;
    workingDirectory: string;
    run?: RunConfig;
    initialView?: View;
    side?: "top" | "bottom" | "left";
    matchTriggerWidth?: boolean;
    onSelectBranch: (branch: string, options?: { create?: boolean }) => void;
    onSelectWorktree: (worktree: WorktreeEntry) => void;
    onSelectNewWorktree?: (baseBranch?: string) => void;
    startsNewWorktree?: boolean;
    worktreeBlockedNote?: string | null;
    onSelectStartIn?: (worktree: boolean) => void;
    worktreeRepositories?: WorktreeRepositoryChoice | null;
    onChooseWorktreeRepositories?: (paths: string[]) => void;
    plainFolder?: { baseBranch: string | null } | null;
    onChooseBaseBranch?: (branch: string) => void;
    onDismiss?: () => void;
  }
  let {
    open = $bindable(),
    triggerEl,
    displayBranch,
    selectedBranch,
    workingDirectory,
    run,
    initialView = "branches",
    side = "bottom",
    matchTriggerWidth = false,
    onSelectBranch,
    onSelectWorktree,
    onSelectNewWorktree,
    startsNewWorktree = false,
    worktreeBlockedNote = null,
    onSelectStartIn,
    worktreeRepositories = null,
    onChooseWorktreeRepositories,
    plainFolder = null,
    onChooseBaseBranch,
    onDismiss,
  }: Props = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();

  let view = $state<View>("branches");
  let query = $state("");
  let openedAt = $state(Date.now());

  const projectRoot = $derived(
    workingDirectory && workingDirectory !== "~"
      ? worktreeProjectRoot(workingDirectory)
      : null,
  );
  const repoCtx = $derived<IpcContext | null>(
    projectRoot ? session.ctxForDirectory(projectRoot) : null,
  );
  const gitServerId = $derived(checkoutPlace(run)?.serverId ?? session.fallbackServerId);
  const gitRefs = $derived(environmentStore.refsFor(gitServerId, projectRoot));
  const pendingDispatch = $derived(pendingClone(run));
  const dispatchNewWorktree = $derived(
    pendingDispatch?.start.kind === "new-worktree" && !pendingDispatch.start.baseBranch,
  );
  const dispatchBaseBranch = $derived(cloneBaseBranch(run));
  const dispatchWorktreePath = $derived(
    pendingDispatch?.start.kind === "worktree" ? pendingDispatch.start.path : null,
  );
  const worktrees = $derived(
    pendingDispatch
      ? environmentStore.dispatchWorktreesFor(run)
      : gitRefs.worktrees,
  );
  const dispatchBranches = $derived(
    pendingDispatch ? environmentStore.dispatchBranchesFor(run) : [],
  );
  const dispatchBranchesLoading = $derived(
    pendingDispatch ? environmentStore.dispatchBranchesLoadingFor(run) : false,
  );
  const refsLoading = $derived(
    !pendingDispatch && environmentStore.refsLoadingFor(gitServerId, projectRoot),
  );
  const refsFetching = $derived(
    !pendingDispatch && environmentStore.refsFetchingFor(gitServerId, projectRoot),
  );
  const worktreeBranches = $derived(worktrees.map((w) => w.branch));
  const shownWorktrees = $derived(
    worktrees.filter((worktree) => matchesSearch(`${worktree.branch} ${worktree.path}`, query)),
  );
  const shownDispatchBranches = $derived(dispatchBranches.filter((branch) => matchesSearch(branch, query)));
  const showsDispatchNewWorktree = $derived(!!pendingDispatch && matchesSearch("New worktree", query));
  const branchRefByName = $derived(new Map(gitRefs.branches.map((ref) => [ref.name, ref])));
  const branches = $derived([
    ...worktreeBranches,
    ...gitRefs.branches.map((ref) => ref.name).filter((branch) => !worktreeBranches.includes(branch)),
  ]);
  const listedBranches = $derived(pickerBranches(gitRefs.branches, new Set([displayBranch])));
  const shownBranches = $derived(branchesMatching(listedBranches, query, BRANCH_ROWS_SHOWN));
  const hasMoreBranches = $derived(
    shownBranches.length === BRANCH_ROWS_SHOWN && listedBranches.length > BRANCH_ROWS_SHOWN,
  );
  const newBranch = $derived(pendingDispatch ? null : newBranchFromSearch(query, branches));


  function handleOpenAutoFocus() {
    if (plainFolder) return;
    if (pendingDispatch) {
      void environmentStore.refreshDispatchWorktrees(
        run,
        (cwd) => session.ctxForDirectory(cwd),
      );
      return;
    }
    if (projectRoot && repoCtx) void environmentStore.refreshRefs(gitServerId, projectRoot, repoCtx, { force: true });
  }

  $effect(() => {
    if (open) {
      view = pendingDispatch || plainFolder ? "worktrees" : initialView;
      query = "";
      openedAt = Date.now();
    }
  });

  function selectBranch(branch: string) {
    open = false;
    onSelectBranch(branch);
  }

  function selectWorktree(worktree: WorktreeEntry) {
    open = false;
    onSelectWorktree(worktree);
  }

  function selectNewWorktree() {
    open = false;
    onSelectNewWorktree?.();
  }

  function selectStartIn(worktree: boolean) {
    if (!(worktree && plainFolder)) open = false;
    onSelectStartIn?.(worktree);
  }

  function selectCurrentBranch() {
    open = false;
    if (startsNewWorktree) onSelectStartIn?.(false);
  }

  function createBranch(branch: string) {
    open = false;
    onSelectBranch(branch, { create: true });
  }

  function selectDispatchBranch(branch: string) {
    open = false;
    onSelectNewWorktree?.(branch);
  }

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault();
    (onDismiss ?? requestInputFocus)();
  }
</script>

{#snippet branchItem(branch: string, isCurrent = false)}
  {@const ref = branchRefByName.get(branch)}
  {@const isWorktree = worktreeBranches.includes(branch)}
  {@const isSelected = !startsNewWorktree && branch === selectedBranch}
  {@const Icon = isWorktree ? TreeStructureIcon : GitBranchIcon}
  <Command.Item
    value={branch}
    onSelect={() => (isCurrent ? selectCurrentBranch() : selectBranch(branch))}
    data-menu-current={isSelected ? "" : undefined}
    class="menu-item-stagger"
  >
    <Icon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
    <span class="min-w-0 flex-1 truncate" title={branch}>{isWorktree ? worktreeDisplayName(branch) : branch}</span>
    {#if isSelected}
      <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
    {:else if ref?.activeAt}
      <span class="shrink-0 text-xs tabular-nums text-(--solus-text-tertiary) opacity-70">{threadTime(ref.activeAt, openedAt)}</span>
    {/if}
  </Command.Item>
{/snippet}

{#snippet startIn()}
  {@const showsThisCheckout = matchesSearch("Start in this checkout", query)}
  {@const showsNewWorktree = matchesSearch("Start in a new worktree", query)}
  {#if onSelectStartIn && !pendingDispatch && (showsThisCheckout || showsNewWorktree)}
    <Command.Group heading="Start in">
      {#if showsThisCheckout}
      <Command.Item
        value="Start in this checkout"
        onSelect={() => selectStartIn(false)}
        data-menu-current={!startsNewWorktree ? "" : undefined}
        class="menu-item-stagger"
      >
        <GitBranchIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
        <span class="min-w-0 flex-1 truncate">{plainFolder ? "This folder" : "This checkout"}</span>
        {#if !startsNewWorktree}
          <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
        {/if}
      </Command.Item>
      {/if}
      {#if showsNewWorktree}
      <Command.Item
        value="Start in a new worktree"
        disabled={!!worktreeBlockedNote}
        onSelect={() => selectStartIn(true)}
        data-menu-current={startsNewWorktree ? "" : undefined}
        class="menu-item-stagger"
      >
        <PlusIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
        <span class="min-w-0 flex-1 truncate">New worktree</span>
        {#if startsNewWorktree}
          <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
        {/if}
      </Command.Item>
      {/if}
      {#if worktreeBlockedNote}
        <p class="text-pretty px-2.5 pb-1 text-xs leading-snug text-(--solus-text-tertiary)">
          {worktreeBlockedNote}
        </p>
      {/if}
    </Command.Group>
  {/if}
  {@render worktreeRepositoryRows()}
{/snippet}

{#snippet worktreeRepositoryRows()}
  {#if startsNewWorktree && worktreeRepositories && onChooseWorktreeRepositories && !pendingDispatch}
    <WorktreeRepositoryRows choice={worktreeRepositories} {query} onChoose={onChooseWorktreeRepositories} />
  {/if}
{/snippet}

{#if displayBranch}
  <Popover.Root bind:open>
    <Popover.Content
      onOpenAutoFocus={handleOpenAutoFocus}
      data-solus-ui
      customAnchor={triggerEl}
      {side}
      align="start"
      sideOffset={6}
      collisionPadding={8}
      onCloseAutoFocus={handleCloseAutoFocus}
      onInteractOutside={(event) => { if (triggerEl?.contains(event.target as Node)) event.preventDefault() }}
      class={`menu-surface z-[10002] ${matchTriggerWidth ? "w-(--bits-popover-anchor-width)" : "w-[min(19.75rem,calc(100vw-2rem))]"} gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome lg:text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0 [&_.menu-row]:text-workspace-chrome [&_[data-slot=command-input]]:text-workspace-chrome`}
    >
      {#if view === "worktrees"}
        <Command.Root shouldFilter={false}>
          <MenuSearch bind:value={query} placeholder="Search worktrees" />
          <Command.List class="max-h-[224px] p-1.5">
            <Command.Empty class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)">No worktrees found</Command.Empty>
            {@render startIn()}
            {#if showsDispatchNewWorktree || shownWorktrees.length > 0 || (refsLoading && worktrees.length === 0)}
            <Command.Group heading="Worktrees">
              {#if showsDispatchNewWorktree}
                <Command.Item
                  value="New worktree"
                  onSelect={selectNewWorktree}
                  data-menu-current={dispatchNewWorktree ? "" : undefined}
                  class="menu-item-stagger"
                >
                  <PlusIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
                  <span class="min-w-0 flex-1 truncate">New worktree</span>
                  {#if dispatchNewWorktree}
                    <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
                  {/if}
                </Command.Item>
              {/if}
              {#each shownWorktrees as worktree (worktree.path)}
                <Command.Item
                  value={`${worktree.branch} ${worktree.path}`}
                  onSelect={() => selectWorktree(worktree)}
                  data-menu-current={dispatchWorktreePath === worktree.path || (!pendingDispatch && worktree.branch === displayBranch) ? "" : undefined}
                  class="menu-item-stagger"
                >
                  <TreeStructureIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
                  <MiddleTruncate value={worktreeDisplayName(worktree.branch)} class="flex-1" />
                  {#if dispatchWorktreePath === worktree.path}
                    <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
                  {/if}
                </Command.Item>
              {/each}
              {#if refsLoading && worktrees.length === 0}
                <Command.Item
                  value="Loading worktrees"
                  disabled
                  class="pointer-events-none text-(--solus-text-tertiary)"
                >
                  <SpinnerGapIcon size={13} class="shrink-0 animate-spin motion-reduce:animate-none" />
                  <span class="min-w-0 flex-1 truncate">Loading worktrees…</span>
                </Command.Item>
              {/if}
            </Command.Group>
            {/if}
            {#if pendingDispatch && (dispatchBranchesLoading || shownDispatchBranches.length > 0)}
              <Command.Group heading="Origin branches">
                {#if dispatchBranchesLoading}
                  <Command.Item
                    value="Loading remote branches"
                    disabled
                    class="pointer-events-none text-(--solus-text-tertiary)"
                  >
                    <SpinnerGapIcon size={13} class="shrink-0 animate-spin motion-reduce:animate-none" />
                    <span class="min-w-0 flex-1 truncate">
                      {dispatchBranches.length > 0 ? "Updating origin branches…" : "Loading origin branches…"}
                    </span>
                  </Command.Item>
                {/if}
                {#each shownDispatchBranches as branch (branch)}
                  <Command.Item
                    value={`remote ${branch}`}
                    onSelect={() => selectDispatchBranch(branch)}
                    data-menu-current={dispatchBaseBranch === branch ? "" : undefined}
                    class="menu-item-stagger"
                  >
                    <GitBranchIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
                    <MiddleTruncate value={branch} class="flex-1" />
                    {#if dispatchBaseBranch === branch}
                      <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
                    {/if}
                  </Command.Item>
                {/each}
              </Command.Group>
            {/if}
          </Command.List>
        </Command.Root>
        {#if plainFolder && startsNewWorktree && onChooseBaseBranch}
          {#await import("./input/PlainFolderBaseBranch.svelte") then { default: PlainFolderBaseBranch }}
            <PlainFolderBaseBranch baseBranch={plainFolder.baseBranch} onChoose={onChooseBaseBranch} />
          {/await}
        {/if}
        <MenuFooter
          hints={[["⏎", pendingDispatch ? "select" : "switch"]]}
          summary={plainFolder
            ? "Not a repository"
            : pendingDispatch
            ? dispatchBranchesLoading
              ? `${worktrees.length} worktrees · loading origin branches`
              : `${worktrees.length} worktrees · ${dispatchBranches.length} origin branches`
            : refsLoading && worktrees.length === 0
              ? "Loading worktrees…"
              : `${worktrees.length} worktrees`}
        />
      {:else}
        <Command.Root shouldFilter={false}>
          <MenuSearch bind:value={query} placeholder="Search branches" />
          <Command.List class="max-h-[288px] overflow-y-auto p-1.5">
            <Command.Empty class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)">No branches found</Command.Empty>

            <Command.Group>
              {#if matchesSearch(displayBranch, query)}
                {@render branchItem(displayBranch, true)}
              {/if}
              {#if onSelectStartIn && matchesSearch("New worktree", query)}
                <Command.Item
                  value="New worktree"
                  disabled={!!worktreeBlockedNote}
                  title={worktreeBlockedNote ?? undefined}
                  onSelect={() => selectStartIn(true)}
                  data-menu-current={startsNewWorktree ? "" : undefined}
                  class="menu-item-stagger"
                >
                  <PlusIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
                  <span class="min-w-0 flex-1 truncate">New worktree</span>
                  {#if startsNewWorktree}
                    <CheckIcon size={12} class="shrink-0 text-(--solus-accent)" />
                  {/if}
                </Command.Item>
              {/if}
            </Command.Group>
            {@render worktreeRepositoryRows()}
            {#if shownBranches.length > 0 || (refsLoading && branches.length === 0)}
              <Command.Group heading="Branches">
                {#each shownBranches as ref (ref.name)}
                  {@render branchItem(ref.name)}
                {/each}
                {#if refsLoading && branches.length === 0}
                  <Command.Item
                    value="Loading branches"
                    disabled
                    class="pointer-events-none text-(--solus-text-tertiary)"
                  >
                    <SpinnerGapIcon size={13} class="shrink-0 animate-spin motion-reduce:animate-none" />
                    <span class="min-w-0 flex-1 truncate">Loading branches…</span>
                  </Command.Item>
                {/if}
              </Command.Group>
            {/if}
            {#if newBranch}
              <Command.Group>
                <Command.Item
                  value={`create branch ${newBranch}`}
                  keywords={[newBranch]}
                  onSelect={() => createBranch(newBranch)}
                  class="menu-item-stagger"
                >
                  <PlusIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
                  <span class="min-w-0 flex-1 truncate">Create branch <span class="font-medium">{newBranch}</span></span>
                </Command.Item>
              </Command.Group>
            {/if}
          </Command.List>
        </Command.Root>
        <MenuFooter
          hints={[["⏎", "check out"]]}
          summary={refsLoading && branches.length === 0
            ? "Loading branches…"
            : refsFetching
              ? `${branches.length} branches · fetching`
              : hasMoreBranches
                ? `${branches.length} branches · search for more`
                : `${branches.length} branches`}
        />
      {/if}
    </Popover.Content>
  </Popover.Root>
{/if}
