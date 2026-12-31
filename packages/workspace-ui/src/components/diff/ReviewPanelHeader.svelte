<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    ChevronLeft as CaretLeftIcon,
    MessageCircle as ChatCircleTextIcon,
    Minimize as ArrowsInIcon,
    Maximize as ArrowsOutIcon,
    FolderTree as FileTreeIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { TurnSnapshot } from "@solus/contracts/types";
  import type { ReviewView } from "../../contexts/workspace/routing/route-registry";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import type { ChangeKind } from "@solus/client-core/change-breakdown";
  import ChangeSummaryPopover from "./ChangeSummaryPopover.svelte";
  import ReviewPanelOverflowMenu from "./ReviewPanelOverflowMenu.svelte";
  import ReviewRepositoryPicker from "./ReviewRepositoryPicker.svelte";
  import ReviewScopePicker from "./ReviewScopePicker.svelte";
  import { hasRepositoryChoice, type DiffRepository } from "./lib/diff-repositories";
  import type { DiffScope } from "@solus/contracts/types";
  import {
    reviewScopeLabel,
    turnScrubberLabel,
    type ChangedFileSummary,
    type GuideHeaderActions,
    type ReviewScopeKind,
  } from "./lib/review-header";

  let {
    view,
    viewTabs,
    branchLabel,
    branchTitle,
    additions,
    deletions,
    changedFiles,
    selectedKinds = null,
    onSelectKinds,
    baseLabel,
    reviewScope = null,
    onSelectScope,
    repositories = [],
    repository = null,
    onSelectRepository,
    turns,
    selectedTurnIndex,
    diffStyle,
    onSetStyle,
    tokenHighlight,
    onToggleTokenHighlight,
    allCollapsed,
    onToggleCollapseAll,
    treeCollapsed,
    onToggleTree,
    onRefresh,
    refreshing,
    guide,
    onOpenFile,
    commentsCount,
    commentsOpen,
    onToggleComments,
    commentsAnchorRef,
    onToggleMaximize = null,
    maximized = false,
    onClose,
  }: {
    view: ReviewView;
    viewTabs?: Snippet;
    branchLabel: string;
    branchTitle?: string;
    additions: number;
    deletions: number;
    changedFiles: ChangedFileSummary[];
    selectedKinds?: ChangeKind[] | null;
    onSelectKinds?: (kinds: ChangeKind[] | null) => void;
    baseLabel: string;
    reviewScope?: ReviewScopeKind | null;
    onSelectScope?: (scope: DiffScope | undefined) => void;
    repositories?: DiffRepository[];
    repository?: DiffRepository | null;
    onSelectRepository?: (path: string) => void;
    turns: TurnSnapshot[];
    selectedTurnIndex: number | null;
    diffStyle: "unified" | "split";
    onSetStyle: (style: "unified" | "split") => void;
    tokenHighlight: boolean;
    onToggleTokenHighlight: () => void;
    allCollapsed: boolean;
    onToggleCollapseAll: () => void;
    treeCollapsed: boolean;
    onToggleTree: () => void;
    onRefresh: () => void;
    refreshing: boolean;
    guide?: GuideHeaderActions;
    onOpenFile: (path: string) => void;
    commentsCount: number;
    commentsOpen: boolean;
    onToggleComments: () => void;
    commentsAnchorRef?: (el: HTMLButtonElement | null) => void;
    onToggleMaximize?: (() => void) | null;
    maximized?: boolean;
    onClose: () => void;
  } = $props();

  const scopeLabel = $derived(
    reviewScope
      ? reviewScopeLabel(reviewScope, turns, selectedTurnIndex).toLowerCase()
      : selectedTurnIndex === null
        ? "all turns"
        : turnScrubberLabel(turns, selectedTurnIndex, "wide").toLowerCase(),
  );

  const maximizeHint = $derived(comboHint("pane.maximize"));

  let commentsBtn: HTMLButtonElement | null = $state(null);
  $effect(() => {
    commentsAnchorRef?.(commentsBtn);
  });
</script>

<div class="@container/band workspace-titlebar shrink-0" data-testid="review-panel-header">
<div
  class="flex min-h-(--solus-chrome-row-h,2.5rem) items-center gap-1.5 @min-[30rem]/band:@max-[38rem]/band:gap-0.5 pr-3 pl-[max(0.75rem,var(--solus-chrome-lead-inset,0px))] @max-[30rem]/band:flex-col @max-[30rem]/band:items-stretch @max-[30rem]/band:gap-0 @max-[30rem]/band:p-0"
>
  <span
    class="contents @max-[30rem]/band:order-2 @max-[30rem]/band:flex @max-[30rem]/band:h-11 @max-[30rem]/band:items-stretch @max-[30rem]/band:border-t @max-[30rem]/band:border-[var(--hairline)] @max-[30rem]/band:px-4"
  >
    {@render viewTabs?.()}
  </span>

  <span
    class="contents @max-[30rem]/band:order-1 @max-[30rem]/band:flex @max-[30rem]/band:h-14 @max-[30rem]/band:items-center @max-[30rem]/band:gap-1.5 @max-[30rem]/band:px-2"
  >
  <button
    type="button"
    class="no-drag hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground active:bg-[var(--wash-2)] active:text-foreground @max-[30rem]/band:flex [-webkit-tap-highlight-color:transparent]"
    aria-label="Back to conversation"
    onclick={onClose}
  >
    <CaretLeftIcon size={19} />
  </button>

  <span class="flex-1"></span>

  {#if commentsCount > 0}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button
            {...tooltipProps}
            bind:this={commentsBtn}
            type="button"
            class="no-drag flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--solus-accent-light) px-2.5 text-chrome-dense font-medium text-(--solus-accent) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area"
            aria-haspopup="dialog"
            aria-expanded={commentsOpen}
            aria-label={`${commentsCount} pending comments`}
            onclick={onToggleComments}
          >
            <ChatCircleTextIcon strokeWidth={1.5} class="size-4 shrink-0" />
            <span class="font-mono tabular-nums">{commentsCount}</span>
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={commentsOpen ? "Hide comments" : "Show all comments"} />
    </TooltipUI.Root>
  {/if}

  <div
    role="group"
    aria-label="Review scope"
    class="no-drag pointer-events-auto flex min-w-0 items-center gap-0.5 rounded-full bg-background p-0.5 shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
  >
    {#if repository && onSelectRepository && hasRepositoryChoice(repositories)}
      <ReviewRepositoryPicker {repositories} {repository} onSelect={onSelectRepository} />
    {/if}

    {#if reviewScope && onSelectScope}
      <ReviewScopePicker scope={reviewScope} {turns} {selectedTurnIndex} onSelect={onSelectScope} />
    {/if}

    <ChangeSummaryPopover
      {branchLabel}
      {branchTitle}
      {additions}
      {deletions}
      files={changedFiles}
      {selectedKinds}
      {onSelectKinds}
      {baseLabel}
      {scopeLabel}
      {onOpenFile}
    />
  </div>

  <div role="group" aria-label="Review panel actions" class="ml-1.5 {PAGE_PILL_GROUP}">
    {#if view === "diff" && changedFiles.length > 0}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <Button
              {...tooltipProps}
              variant="ghost"
              size="icon-sm"
              class="{PAGE_PILL_ICON_BTN} @max-[36rem]/band:hidden"
              aria-label={treeCollapsed ? "Show file tree" : "Hide file tree"}
              aria-pressed={!treeCollapsed}
              onclick={onToggleTree}
            >
              <FileTreeIcon strokeWidth={1.5} class="size-4" />
            </Button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content
          value={`${treeCollapsed ? "Show file tree" : "Hide file tree"} (${comboHint("diff-panel.toggle-tree")})`}
        />
      </TooltipUI.Root>
    {/if}

    <ReviewPanelOverflowMenu
      {view}
      {diffStyle}
      {onSetStyle}
      {tokenHighlight}
      {onToggleTokenHighlight}
      {allCollapsed}
      {onToggleCollapseAll}
      {onRefresh}
      {refreshing}
      {guide}
      hasFiles={changedFiles.length > 0}
    />

    {#if onToggleMaximize}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <Button
              {...tooltipProps}
              variant="ghost"
              size="icon-sm"
              class="{PAGE_PILL_ICON_BTN} @max-[30rem]/band:hidden"
              aria-label={maximized ? "Restore panel size" : "Maximize panel"}
              onclick={onToggleMaximize}
            >
              {#if maximized}
                <ArrowsInIcon strokeWidth={1.5} class="size-4" />
              {:else}
                <ArrowsOutIcon strokeWidth={1.5} class="size-4" />
              {/if}
            </Button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content
          value={`${maximized ? "Restore panel" : "Maximize panel"}${maximizeHint ? ` (${maximizeHint})` : ""}`}
        />
      </TooltipUI.Root>
    {/if}

    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <Button
            {...tooltipProps}
            variant="ghost"
            size="icon-sm"
            class="{PAGE_PILL_ICON_BTN} @max-[30rem]/band:hidden"
            aria-label="Close review"
            data-testid="review-panel-close"
            onclick={onClose}
          >
            <XIcon strokeWidth={1.5} class="size-4" />
          </Button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content value={`Close review (${comboHint("diff-panel.close")})`} />
    </TooltipUI.Root>
  </div>
  </span>
</div>
</div>
