<script lang="ts">
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { tick, untrack } from "svelte";
  import {
    ChevronRight as CaretRightIcon,
    FileText as FileTextIcon,
  } from "@lucide/svelte";
  import { getWorkspaceContext, groupKeyFor } from "../../contexts";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import { sessionTreeStore } from "../../contexts/sessions/session-tree.store.svelte";
  import { childRows, childRowsIn, mergedFileChanges, scopedNodes, type AgentScope } from "@solus/client-core/session-tree";
  import type { ChangedFileStat } from "@solus/contracts/git-types";
  import AgentFilter from "../session/artifacts/AgentFilter.svelte";
  import { agentFilterOptions } from "../session/artifacts/lib/agent-filter";
  import {
    diffSummaryStore,
    type DiffSummaryScope,
  } from "./diff-summary.store.svelte";
  import {
    buildDiffSummaryTree,
    changeRatio,
    diffCountLine,
    flattenDiffTree,
    type DiffFolderNode,
    type DiffTotals,
  } from "./lib/diff-summary-tree";
  import { revealInTranscript } from "./lib/reveal-in-transcript";
  import { diffRepositories } from "../diff/lib/diff-repositories";
  import {
    repositoryChanges,
    sessionFolderFiles,
    summaryFilePath,
    summaryPaths,
    summaryRepositories,
  } from "./lib/change-repositories";

  interface Props {
    tabId: string;
    changedFiles?: string[];
    scope?: DiffSummaryScope;
    onOpenDiff?: (filePath?: string, repositoryPath?: string) => void;
    onOpenFile?: (filePath: string) => void;
    embedded?: boolean;
    agentWindow?: { from: number; until: number | null } | null;
    totals?: DiffTotals | null;
  }
  let {
    tabId,
    changedFiles,
    scope = { kind: "session" },
    onOpenDiff,
    onOpenFile,
    embedded = false,
    agentWindow = null,
    totals = null,
  }: Props = $props();

  const session = getWorkspaceContext();
  const router = session.router;

  const sessionId = $derived(session.tabs[tabId]?.sessionId ?? "");

  let cardEl = $state<HTMLElement>();
  let isExpanded = $state(untrack(() => embedded));

  $effect(() => {
    if (totals && !isExpanded) return;
    diffSummaryStore.refresh(session, sessionId, scope, changedFiles);
  });

  const serverId = $derived(sessionId ? session.serverIdForSession(sessionId) : "");
  $effect(() => {
    if (!isExpanded || !sessionId || !serverId) return;
    return sessionTreeStore.retain(serverId, sessionId);
  });
  const sessionTree = $derived(isExpanded ? sessionTreeStore.treeFor(sessionId) : null);
  const started = $derived.by(() => {
    if (!sessionTree) return [];
    return agentWindow ? childRowsIn(sessionTree, sessionId, Date.now(), agentWindow) : childRows(sessionTree, sessionId, Date.now());
  });
  const filterOptions = $derived(agentFilterOptions(sessionId, started));
  let pickedScope = $state<AgentScope | null>(null);
  const agentScope = $derived(
    pickedScope !== null && filterOptions.some((option) => option.scope === pickedScope) ? pickedScope : sessionId,
  );
  const ownStats = $derived(diffSummaryStore.statsFor(sessionId, scope));
  const scopedOthers = $derived.by((): { sessionId: string; files: ChangedFileStat[] }[] => {
    if (!sessionTree || agentScope === sessionId) return [];
    const ids = new Set(agentScope === "all" ? started.map((row) => row.sessionId) : [agentScope]);
    return scopedNodes(sessionTree, "all")
      .filter((node) => ids.has(node.record.sessionId))
      .map((node) => ({ sessionId: node.record.sessionId, files: node.digest?.changes?.files ?? [] }));
  });
  const repositories = $derived(isExpanded ? diffRepositories(session.sessions.byId[sessionId]) : []);
  const fileRepositories = $derived(summaryRepositories(repositories));
  const ownDigest = $derived(sessionTree?.nodes.find((node) => node.record.sessionId === sessionId)?.digest ?? null);
  const folderFiles = $derived(scope.kind === "session" ? sessionFolderFiles(ownDigest?.changes, fileRepositories) : []);
  const repositoryRows = $derived(
    agentScope !== sessionId || (scope.kind === "turn" && !agentWindow)
      ? []
      : repositoryChanges(ownDigest, scope.kind === "turn" ? agentWindow : null),
  );
  const ownTree = $derived(
    buildDiffSummaryTree(
      summaryPaths(changedFiles, repositories, folderFiles),
      folderFiles.length > 0 ? [...ownStats, ...folderFiles] : ownStats,
      fileRepositories,
    ),
  );
  const tree = $derived(
    agentScope === sessionId
      ? ownTree
      : buildDiffSummaryTree(undefined, mergedFileChanges([agentScope === "all" ? ownStats : [], ...scopedOthers.map((other) => other.files)])),
  );
  const countLine = $derived(diffCountLine(tree, totals));

  function startedOwnerOf(path: string): string | null {
    if (agentScope === sessionId || (agentScope === "all" && ownStats.some((stat) => stat.path === path))) return null;
    return scopedOthers.find((other) => other.files.some((file) => file.path === path))?.sessionId ?? null;
  }

  function openPath(path: string) {
    const owner = startedOwnerOf(path);
    if (owner) router.navigate({ name: "artifacts", params: { sessionId: owner, serverId } });
    else onOpenDiff?.(path);
  }

  function openWhole() {
    if (agentScope !== sessionId && agentScope !== "all") router.navigate({ name: "artifacts", params: { sessionId: agentScope, serverId } });
    else onOpenDiff?.();
  }
  let expanded = $state<ReadonlySet<string>>(new Set());
  let unfolded = $state<ReadonlySet<string>>(new Set());

  const rows = $derived(flattenDiffTree(tree, expanded, unfolded));

  async function reveal() {
    if (embedded) return;
    await tick();
    if (cardEl) revealInTranscript(cardEl);
  }

  function toggleCard() {
    isExpanded = !isExpanded;
    if (isExpanded) void reveal();
  }

  function toggleFolder(folder: DiffFolderNode) {
    const next = new Set(expanded);
    if (!next.delete(folder.path)) next.add(folder.path);
    expanded = next;
    void reveal();
  }

  function showAllIn(folderPath: string) {
    unfolded = new Set(unfolded).add(folderPath);
    void reveal();
  }

  const STATUS_LABEL = { A: "Added", M: "Modified", D: "Deleted", R: "Renamed" } as const;

  const indentFor = (depth: number) =>
    `calc(var(--diff-row-pad) + ${depth} * var(--diff-indent))`;

  const openFilePath = $derived.by(() => {
    const panes = session.sessionWindows.panesFor(sessionId);
    const review = panes
      ? (panes.active === "review" ? panes.review : null)
      : (router.companionSurface?.name === "review" ? router.companionSurface.params : null);
    return review?.view === "diff" ? review.filePath ?? null : null;
  });
</script>

{#if ownTree.total > 0 || (totals?.files ?? 0) > 0}
  <div
    bind:this={cardEl}
    class="diff-summary px-[0.8125rem] py-[0.6875rem] {embedded
      ? 'diff-summary-embedded'
      : 'rounded-2xl'}"
    data-testid="diff-summary"
  >
    <div class="diff-summary-header flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        class="diff-header flex min-w-[9rem] flex-1 items-center gap-2 overflow-hidden"
        aria-expanded={isExpanded}
        onclick={toggleCard}
      >
        <CaretRightIcon
          size={10}
          weight="bold"
          class="shrink-0 text-(--muted-foreground) opacity-45 transition-transform duration-150 {isExpanded
            ? 'rotate-90'
            : ''}"
        />
        <span class="truncate text-transcript-meta text-(--muted-foreground)">
          {countLine.files} file{countLine.files === 1 ? "" : "s"} changed
          {#if countLine.folders > 1}<span class="opacity-55">in {countLine.folders} folders</span>{/if}
        </span>
        <span class="flex-1"></span>
        <span class="diff-add tabular-nums">+{countLine.additions}</span>
        <span class="diff-del tabular-nums" class:is-zero={countLine.deletions === 0}>−{countLine.deletions}</span>
      </button>
      {#if onOpenDiff}
        <button type="button" class="diff-open-all" onclick={openWhole}>
          {agentScope !== sessionId && agentScope !== "all" ? "Open its threads" : "Open in the diff pane"}
        </button>
      {/if}
    </div>

    {#if isExpanded && filterOptions.length > 0}
      <div class="mt-[0.4375rem]">
        <AgentFilter options={filterOptions} selected={agentScope} onSelect={(next) => (pickedScope = next)} />
      </div>
    {/if}
    {#if isExpanded && repositoryRows.length > 0}
      <div class="-mx-1.5 mt-[0.4375rem] flex flex-col gap-px" role="group" aria-label="Changes by repository">
        {#each repositoryRows as row (row.repositoryPath)}
          <button
            type="button"
            class="diff-row"
            disabled={!onOpenDiff}
            title="Open the diff of {row.name}"
            data-testid="diff-summary-repository"
            onclick={() => onOpenDiff?.(undefined, row.repositoryPath)}
          >
            <ProjectFavicon projectKey={groupKeyFor(serverId, row.repositoryPath)} class="size-[13px]" />
            <span class="diff-path font-mono truncate">{row.name}</span>
            <span class="shrink-0 font-mono text-transcript-meta text-(--muted-foreground) opacity-55">
              {row.filesChanged} file{row.filesChanged === 1 ? "" : "s"}
            </span>
            <span class="flex-1"></span>
            <span class="diff-add tabular-nums" class:is-zero={row.additions === 0}>+{row.additions}</span>
            <span class="diff-del tabular-nums" class:is-zero={row.deletions === 0}>−{row.deletions}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if isExpanded && tree.total === 0}
      <p class="m-0 mt-[0.4375rem] text-transcript-meta text-(--muted-foreground)">No changed files.</p>
    {/if}
    {#if isExpanded}
      <div class="diff-body mt-[0.4375rem] flex flex-col gap-px">
        {#each rows as row (row.kind === "more" ? `more:${row.folderPath}` : row.kind === "file" ? row.node.path : `dir:${row.node.path}`)}
          {#if row.kind === "folder"}
            {@const ratio = changeRatio(row.node)}
            <button
              type="button"
              class="diff-row"
              style="padding-left:{indentFor(row.depth)}"
              aria-expanded={expanded.has(row.node.path)}
              onclick={() => toggleFolder(row.node)}
            >
              <CaretRightIcon
                size={9}
                weight="bold"
                class="shrink-0 text-(--muted-foreground) opacity-45 transition-transform duration-150 {expanded.has(
                  row.node.path,
                )
                  ? 'rotate-90'
                  : ''}"
              />
              {#if row.node.repositoryPath}
                <ProjectFavicon projectKey={groupKeyFor(serverId, row.node.repositoryPath)} class="size-[13px]" />
              {:else}
                <FileIcon path={`${row.node.path}/`} size={13} />
              {/if}
              <span class="diff-path font-mono truncate">{row.node.label}</span>
              <span class="shrink-0 font-mono text-transcript-meta text-(--muted-foreground) opacity-55">
                {row.node.fileCount}
              </span>
              <span class="flex-1"></span>
              <span class="diff-bar shrink-0 flex overflow-hidden rounded-full">
                <span class="diff-bar-add" style="width:{ratio.added}%"></span>
                <span class="diff-bar-del" style="width:{ratio.removed}%"></span>
              </span>
              <span class="diff-add tabular-nums" class:is-zero={row.node.additions === 0}>
                +{row.node.additions}
              </span>
              <span class="diff-del tabular-nums" class:is-zero={row.node.deletions === 0}>
                −{row.node.deletions}
              </span>
            </button>
          {:else if row.kind === "file"}
            <div
              class="diff-file-row"
              class:is-open={openFilePath === row.node.path}
            >
              <button
                type="button"
                class="diff-row min-w-0 flex-1 overflow-hidden"
                style="padding-left:{indentFor(row.depth)}"
                aria-current={openFilePath === row.node.path ? "true" : undefined}
                title="{STATUS_LABEL[row.node.status]} · {row.node.path}"
                onclick={() => openPath(row.node.path)}
              >
                <span class="diff-status status-{row.node.status} font-mono shrink-0">{row.node.status}</span>
                <FileIcon path={row.node.path} size={13} />
                <span class="diff-path font-mono truncate">{row.node.name}</span>
                <span class="flex-1"></span>
                <span class="diff-file-counts">
                  <span class="diff-add tabular-nums" class:is-zero={row.node.additions === 0}>
                    +{row.node.additions}
                  </span>
                  <span class="diff-del tabular-nums" class:is-zero={row.node.deletions === 0}>
                    −{row.node.deletions}
                  </span>
                </span>
              </button>
              {#if onOpenFile && row.node.status !== "D" && !startedOwnerOf(row.node.path)}
                <button
                  type="button"
                  class="diff-file-open"
                  title="Open {row.node.path} in the file pane"
                  aria-label="Open {row.node.path} in the file pane"
                  onclick={() => onOpenFile(summaryFilePath(row.node.path, repositories))}
                >
                  <FileTextIcon size={12} />
                </button>
              {/if}
            </div>
          {:else}
            <button
              type="button"
              class="diff-row"
              style="padding-left:{indentFor(row.depth)}"
              onclick={() => showAllIn(row.folderPath)}
            >
              <span class="diff-label-offset shrink-0"></span>
              <span class="font-mono text-transcript-meta text-(--muted-foreground) opacity-55">
                {row.hidden} more in this folder
              </span>
              <span class="flex-1"></span>
              <span class="text-transcript-meta font-medium">Show</span>
            </button>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .diff-summary {
    --diff-indent: 1.375rem;
    --diff-row-pad: 0.375rem;
    --diff-row-gap: 0.5rem;
    --diff-row-block-pad: 0.25rem;
    --diff-bar-width: 2.125rem;

    width: max(75%, min(100%, 22rem));
    background: var(--card);
    box-shadow: 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 15%, transparent);
  }

  .diff-summary-embedded {
    width: 100%;
    background: transparent;
    box-shadow: none;
  }
  .diff-body {
    max-height: min(24rem, 40vh);
    margin-inline: -0.375rem;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .diff-header {
    border: none;
    background: transparent;
    padding: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .diff-row {
    display: flex;
    align-items: center;
    gap: var(--diff-row-gap);
    border: none;
    border-radius: 0.375rem;
    padding: var(--diff-row-block-pad) var(--diff-row-pad);
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .diff-row:hover {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }

  .diff-file-row {
    display: flex;
    align-items: center;
    border-radius: 0.375rem;
  }
  .diff-file-row:hover,
  .diff-file-row:focus-within {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }
  .diff-file-row.is-open {
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--solus-accent) 34%, transparent);
  }
  .diff-file-row .diff-row:hover {
    background: transparent;
  }

  .diff-file-open {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 0.3125rem;
    padding: var(--diff-row-block-pad) var(--diff-row-pad);
    background: transparent;
    color: var(--muted-foreground);
    cursor: pointer;
  }
  .diff-file-open:hover {
    color: var(--foreground);
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
  }

  .diff-file-counts {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--diff-row-gap);
  }

  @media (hover: hover) {
    .diff-file-open {
      display: none;
    }
    .diff-file-row:hover .diff-file-open,
    .diff-file-row:focus-within .diff-file-open {
      display: flex;
    }
    .diff-file-row:hover .diff-file-counts,
    .diff-file-row:focus-within .diff-file-counts {
      display: none;
    }
  }


  .diff-status {
    width: 0.5625rem;
    font-size: var(--text-transcript-meta);
  }

  .diff-label-offset {
    width: 1.875rem;
  }
  .status-A {
    color: color-mix(in oklch, var(--chart-3) 62%, var(--foreground));
  }
  .status-M {
    color: color-mix(in oklch, var(--chart-2) 66%, var(--foreground));
  }
  .status-D {
    color: color-mix(in oklch, var(--destructive) 62%, var(--foreground));
  }
  .status-R {
    color: color-mix(in oklch, var(--chart-4) 66%, var(--foreground));
  }

  .diff-path {
    min-width: 0;
    font-size: var(--text-transcript-meta);
  }

  .diff-add,
  .diff-del {
    flex-shrink: 0;
    font-size: var(--text-transcript-meta);
    font-variant-numeric: tabular-nums;
  }
  .diff-add {
    color: var(--solus-diff-added-text-vivid);
  }
  .diff-del {
    color: var(--solus-diff-removed-text-vivid);
  }
  .diff-add.is-zero,
  .diff-del.is-zero {
    color: inherit;
    opacity: 0.3;
  }

  .diff-bar {
    width: var(--diff-bar-width);
    height: 0.1875rem;
    background: color-mix(in oklch, var(--foreground) 8%, transparent);
  }
  .diff-bar-add {
    background: color-mix(in oklch, var(--chart-3) 62%, transparent);
  }
  .diff-bar-del {
    background: color-mix(in oklch, var(--destructive) 55%, transparent);
  }

  .diff-open-all {
    flex-shrink: 0;
    border: none;
    background: transparent;
    padding: 0;
    color: var(--solus-text-primary);
    font-size: var(--text-transcript-meta);
    font-weight: 500;
    cursor: pointer;
  }
  .diff-open-all:hover {
    text-decoration: underline;
    text-underline-offset: 0.15625rem;
  }
</style>
