<script module lang="ts">
  export interface HeaderStats {
    files: number;
    additions: number;
    deletions: number;
  }
</script>

<script lang="ts">
  import {
    GitCommitHorizontal as GitCommitIcon,
    MessageCircle as ChatCircleTextIcon,
    PanelLeft as SidebarSimpleIcon,
    PanelRight as FileTreeIcon,
    Columns3 as ColumnsIcon,
    RotateCw as ArrowClockwiseIcon,
    Shrink as ArrowsInLineVerticalIcon,
    Expand as ArrowsOutLineVerticalIcon,
  } from "@lucide/svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import ChangeSummaryPopover from "./ChangeSummaryPopover.svelte";
  import type { ChangedFileSummary } from "./lib/review-header";
  import type { ChangeKind } from "@solus/client-core/change-breakdown";
  import DiffLayoutToggle from "./DiffLayoutToggle.svelte";
  import DiffTokenToggle from "./DiffTokenToggle.svelte";
  import { MONO_FONT } from "../../lib/diffTheme";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";
  import { worktreeDisplayName } from "../../lib/git-context";
  import type { ViewedFilesStatus } from "./lib/viewed-toggle";
  import { comboHint } from "../../lib/keybindings/manifest";

  const treeHint = comboHint("diff-panel.toggle-tree");

  interface Props {
    isWorktree: boolean;
    worktreeBranch: string;
    targetBranch: string;
    fallbackBranch: string | null;
    headerStats: HeaderStats | null;
    changedFiles: ChangedFileSummary[];
    selectedKinds: ChangeKind[] | null;
    onSelectKinds: (kinds: ChangeKind[] | null) => void;
    onOpenFile: (path: string) => void;
    diffStyle: "unified" | "split";
    onSetStyle: (style: "unified" | "split") => void;
    tokenHighlight: boolean;
    onToggleTokenHighlight: () => void;
    allCollapsed: boolean;
    onToggleCollapseAll: () => void;
    filesCount: number;
    treeCollapsed: boolean;
    onToggleTree: () => void;
    onRefresh: () => void;
    refreshing: boolean;
    onOpenFiles: () => void;
    commentsCount: number;
    commentsOpen: boolean;
    onToggleComments: () => void;
    commentsAnchorRef?: (el: HTMLButtonElement | null) => void;
    hasHostHeaderRow?: boolean;
    commitSha?: string | null;
    onClearCommitScope?: () => void;
    viewedStatus?: ViewedFilesStatus | null;
  }

  let {
    isWorktree,
    worktreeBranch,
    targetBranch,
    fallbackBranch,
    headerStats,
    changedFiles,
    selectedKinds,
    onSelectKinds,
    onOpenFile,
    diffStyle,
    onSetStyle,
    tokenHighlight,
    onToggleTokenHighlight,
    allCollapsed,
    onToggleCollapseAll,
    filesCount,
    treeCollapsed,
    onToggleTree,
    onRefresh,
    refreshing,
    onOpenFiles,
    commentsCount,
    commentsOpen,
    onToggleComments,
    commentsAnchorRef,
    hasHostHeaderRow = false,
    commitSha = null,
    onClearCommitScope,
    viewedStatus = null,
  }: Props = $props();

  const branchLabel = $derived(
    isWorktree
      ? `${worktreeDisplayName(worktreeBranch)} → ${targetBranch}`
      : fallbackBranch,
  );

  let commentsBtn: HTMLButtonElement | null = $state(null);

  $effect(() => {
    commentsAnchorRef?.(commentsBtn);
  });
</script>

<div
  class="text-xs diff-toolbar {hasHostHeaderRow ? '' : 'workspace-titlebar'}"
  class:is-subrow={hasHostHeaderRow}
  data-testid="diff-toolbar"
>
  <div class="toolbar-section toolbar-left">
    <div
      role="group"
      aria-label="Diff scope"
      class="no-drag pointer-events-auto flex min-w-0 items-center gap-0.5 rounded-full bg-background p-0.5 shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
    >
      {#if commitSha}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <button
                {...tooltipProps}
                type="button"
                onclick={onClearCommitScope}
                disabled={!onClearCommitScope}
                aria-label={`Showing commit ${commitSha.slice(0, 7)}. View all changes`}
                class="no-drag inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-0 h-7 rounded-full bg-transparent px-2.5 text-workspace-chrome transition-colors hover:bg-[var(--wash-1)] font-mono text-(--solus-accent) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:tap-area"
              >
                <GitCommitIcon strokeWidth={1.5} class="size-4" />
                <span>{commitSha.slice(0, 7)}</span>
              </button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={"View all changes"} />
        </TooltipUI.Root>
      {/if}

      <ChangeSummaryPopover
        branchLabel={branchLabel || "Changed files"}
        additions={headerStats?.additions ?? 0}
        deletions={headerStats?.deletions ?? 0}
        files={changedFiles}
        baseLabel={targetBranch}
        scopeLabel="All"
        {selectedKinds}
        {onSelectKinds}
        {onOpenFile}
      />
    </div>
    {#if viewedStatus}
      <span
        class="min-w-0 truncate text-xs tabular-nums {viewedStatus.error ? 'text-destructive' : 'text-(--solus-text-tertiary)'}"
        title={viewedStatus.error ?? undefined}
        role={viewedStatus.error ? "alert" : undefined}
      >
        {viewedStatus.text}
      </span>
    {/if}
  </div>

  <div class="flex-1 desktop-only"></div>

  <div class="toolbar-section toolbar-right">
    {#if filesCount > 0}
      <button
        type="button"
        onclick={onOpenFiles}
        class="no-drag hidden shrink-0 cursor-pointer items-center gap-1.5 border-0 h-8 rounded-full bg-background px-2.5 text-workspace-chrome text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)] transition-colors hover:bg-[var(--wash-1)] font-secondary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) pointer-coarse:tap-area max-md:flex [-webkit-tap-highlight-color:transparent]"
        aria-label="Browse changed files"
      >
        <SidebarSimpleIcon strokeWidth={1.5} class="size-4" />
        <span class="tabular-nums">{filesCount}</span>
      </button>
    {/if}


    <div role="group" aria-label="Diff actions" class={PAGE_PILL_GROUP}>
    <span class="desktop-only">
      <DiffLayoutToggle {diffStyle} {onSetStyle} inPill />
    </span>

    <span class="mobile-only">
      <Button
        variant="ghost"
        size="icon-sm"
        onclick={() => onSetStyle(diffStyle === "split" ? "unified" : "split")}
        aria-label={diffStyle === "split"
          ? "Switch to unified view"
          : "Switch to split view"}
        aria-pressed={diffStyle === "split"}
        class={PAGE_PILL_ICON_BTN}
      >
        <ColumnsIcon strokeWidth={1.5} class="size-4" />
      </Button>
    </span>

    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <span {...tooltipProps} class="inline-flex">
      <Button
        variant="ghost"
        size="icon-sm"
        onclick={onRefresh}
        disabled={refreshing}
        aria-label="Refresh diff"
        class={PAGE_PILL_ICON_BTN}
      >
        <span class="flex" class:refresh-spin={refreshing}>
          <ArrowClockwiseIcon strokeWidth={1.5} class="size-4" />
        </span>
      </Button>
    </span>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={`Refresh diff (${comboHint("diff-panel.refresh")})`} />
    </TooltipUI.Root>

    {#if filesCount > 0}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <span {...tooltipProps}
        class="desktop-only"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          onclick={onToggleCollapseAll}
          aria-label={allCollapsed ? "Expand all files" : "Collapse all files"}
          class={PAGE_PILL_ICON_BTN}
        >
          {#if allCollapsed}
            <ArrowsOutLineVerticalIcon strokeWidth={1.5} class="size-4" />
          {:else}
            <ArrowsInLineVerticalIcon strokeWidth={1.5} class="size-4" />
          {/if}
        </Button>
      </span>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={allCollapsed ? "Expand all files" : "Collapse all files"} />
      </TooltipUI.Root>
    {/if}

    {#if filesCount > 0}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <span {...tooltipProps}
        class="desktop-only"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          onclick={onToggleTree}
          aria-label={treeCollapsed ? "Show file tree" : "Hide file tree"}
          aria-pressed={!treeCollapsed}
          class={PAGE_PILL_ICON_BTN}
        >
          <FileTreeIcon strokeWidth={1.5} class="size-4" />
        </Button>
      </span>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={treeCollapsed
          ? `Show file tree (${treeHint})`
          : `Hide file tree (${treeHint})`} />
      </TooltipUI.Root>
    {/if}

    <span class="desktop-only">
      <DiffTokenToggle {tokenHighlight} onToggle={onToggleTokenHighlight} shortcutHint={comboHint("diff-panel.toggle-token-hl")} />
    </span>
    </div>

    {#if commentsCount > 0}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <span {...tooltipProps}
        class="inline-flex"
      >
        <button
          bind:this={commentsBtn}
          type="button"
          onclick={onToggleComments}
          class="no-drag inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--solus-accent-light) px-2.5 text-(--solus-accent) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) pointer-coarse:tap-area"
          aria-haspopup="dialog"
          aria-expanded={commentsOpen}
        >
          <ChatCircleTextIcon size={15} strokeWidth={1.5} />
          <span
            style="font-family:{MONO_FONT};font-size:var(--solus-font-ui-sm)"
            class="font-medium tabular-nums"
          >
            {commentsCount}
          </span>
        </button>
      </span>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={commentsOpen ? "Hide comments" : "Show all comments"} />
      </TooltipUI.Root>
    {/if}

  </div>
</div>

<style>

  .diff-toolbar {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-height: var(--solus-chrome-row-h, 2.5rem);
    padding-block: 0;
    padding-right: max(0.75rem, var(--solus-pane-chrome-inset, 0px));
    padding-left: max(0.75rem, var(--solus-chrome-lead-inset, 0px));
    border-bottom: 0.0625rem solid
      color-mix(in srgb, var(--solus-container-border) 50%, transparent);
    flex-shrink: 0;
  }

  .diff-toolbar.is-subrow {
    min-height: 2.25rem;
    padding-left: 0.75rem;
    padding-right: 0.75rem;
    border-bottom: 0;
  }

  @media (max-width: 767px) {
    .diff-toolbar {
      gap: 0.5rem;
      padding-left: 0.5rem;
      padding-top: env(safe-area-inset-top, 0);
    }
    .diff-toolbar.is-subrow {
      padding-left: 0.5rem;
      padding-right: 0.5rem;
    }
  }

  .toolbar-section {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .toolbar-left {
    flex: 1 1 0;
    min-width: 0;
    justify-content: flex-start;
  }
  .toolbar-right {
    flex: 1 1 0;
    min-width: 0;
    justify-content: flex-end;
    gap: 0.375rem;
  }

  .desktop-only {
    display: flex;
  }

  .mobile-only {
    display: none;
  }

  @media (max-width: 767px) {
    .desktop-only {
      display: none !important;
    }
    .mobile-only {
      display: inline-flex;
    }
  }

  .refresh-spin {
    animation: diff-refresh-spin 0.8s linear infinite;
  }
  @keyframes diff-refresh-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

</style>
