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

  /**
   * The review panel's one chrome row.
   *
   * It carries navigation and state and nothing else: where you are (the tabs),
   * which change you read (the scope, or one turn of the session), what changed
   * (the branch and its two counts), the file tree toggle on the Diff tab, and
   * the two window controls. Anything else the *view* can be configured to do —
   * unified/split, collapse, token highlighting, refresh — lives under the
   * overflow, whose contents follow the active tab.
   *
   * There is no rule under it and no divider beside it. Separation comes from
   * the gap before the action pill and from the body's own surface.
   *
   * Height is the workspace chrome row rather than the mock's flat 46px: this
   * row shares a baseline with the tab strip in the pane beside it, and macOS
   * grows that row to clear the traffic lights.
   */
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
    /** The host's Map · Guide · Diff row. The host owns it because the Guide
     *  tab reports generation state this panel knows nothing about. */
    viewTabs?: Snippet;
    branchLabel: string;
    branchTitle?: string;
    additions: number;
    deletions: number;
    changedFiles: ChangedFileSummary[];
    selectedKinds?: ChangeKind[] | null;
    onSelectKinds?: (kinds: ChangeKind[] | null) => void;
    baseLabel: string;
    /** Which change the review reads. Null where the host fixes the scope, such
     *  as a pull request, so the band has no picker. */
    reviewScope?: ReviewScopeKind | null;
    onSelectScope?: (scope: DiffScope | undefined) => void;
    /** The repositories of the session. The picker shows only when there is
     *  more than one. */
    repositories?: DiffRepository[];
    repository?: DiffRepository | null;
    onSelectRepository?: (path: string) => void;
    /** Empty where turns are not a scope this panel can take — a panel
     *  embedded in a surface that owns the scope itself. */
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
    /** The guide's state and its one action, on the Guide tab. Absent where the
     *  host has no guide. */
    guide?: GuideHeaderActions;
    onOpenFile: (path: string) => void;
    commentsCount: number;
    commentsOpen: boolean;
    onToggleComments: () => void;
    commentsAnchorRef?: (el: HTMLButtonElement | null) => void;
    /** Absent where the surface has no pane to maximize (the web client's
     *  full-height sheet). */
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

<!-- The band measures the *panel's* width, not the window's. A review panel is
     legally ~356px wide beside a companion pane, so a window-width reading here
     would be wrong by the whole split.

     The container is declared on this wrapper rather than on the band itself,
     because an element cannot query itself: the band carried `@container/band`
     and `@min-[…]/band` on the same class list, so every rung it declared for
     its own geometry was dead — no error, no warning, just a row that never
     changed shape. The rungs on its *children* fired all along, which is what
     made the defect invisible.

     ── The record rung (`@max-[30rem]/band`) ──
     Six slots on one 40px row do not fit a phone, and the two that got pushed
     off the end were the pane controls — so the review covered the conversation
     with no way back to it. The record leads with the platform's back chevron,
     the pane cluster stands down (one pane), and the tabs take a row of their
     own underneath. The scope picker stays, so a phone can still pick a turn. -->
<div class="@container/band workspace-titlebar shrink-0" data-testid="review-panel-header">
<div
  class="flex min-h-(--solus-chrome-row-h,2.5rem) items-center gap-1.5 pr-3 pl-[max(0.75rem,var(--solus-chrome-lead-inset,0px))] @max-[30rem]/band:flex-col @max-[30rem]/band:items-stretch @max-[30rem]/band:gap-0 @max-[30rem]/band:p-0"
>
  <!-- Above the rung these wrappers are not boxes at all, so the desktop band
       is the same single row of slots it has always been. -->
  <span
    class="contents @max-[30rem]/band:order-2 @max-[30rem]/band:flex @max-[30rem]/band:h-11 @max-[30rem]/band:items-stretch @max-[30rem]/band:border-t @max-[30rem]/band:border-[var(--hairline)] @max-[30rem]/band:px-4"
  >
    {@render viewTabs?.()}
  </span>

  <span
    class="contents @max-[30rem]/band:order-1 @max-[30rem]/band:flex @max-[30rem]/band:h-14 @max-[30rem]/band:items-center @max-[30rem]/band:gap-1.5 @max-[30rem]/band:px-2"
  >
  <!-- The way out, and at this rung the only one: the ✕ it stands in for was
       the last control on a row that overflowed, so it was never reachable. -->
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
    <!-- Pending comments are this panel's one piece of unsent work, so they
         keep a slot on the band rather than a row in the menu. -->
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

  <!-- What the review covers — repository, scope, and the change summary —
       shares one pill, the same shape as the actions pill beside it. It may
       shrink, so the summary truncates before the actions are pushed off. -->
  <div
    role="group"
    aria-label="Review scope"
    class="no-drag pointer-events-auto flex min-w-0 items-center gap-0.5 rounded-full bg-background p-0.5 shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
  >
    {#if repository && onSelectRepository && hasRepositoryChoice(repositories)}
      <!-- Which repository, before which change of it: the scope, the turns and
           the summary beside this control all belong to the repository it names. -->
      <ReviewRepositoryPicker {repositories} {repository} onSelect={onSelectRepository} />
    {/if}

    {#if reviewScope && onSelectScope}
      <!-- One control, three consequences: the map re-areas, the guide re-reads
           and the diff re-hunks off the same scope. That is why it is on the band
           and not in the menu. -->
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

  <!-- The tree toggle, the view's menu and the window controls share one pill.
       A plain group, not ButtonGroup: that primitive squares the inner corners
       and joins borders, and a pill wants neither. -->
  <div role="group" aria-label="Review panel actions" class="ml-1.5 {PAGE_PILL_GROUP}">
    {#if view === "diff" && changedFiles.length > 0}
      <!-- The tree is how a reader moves between files, so its toggle keeps a
           slot on the band. A stacked pane never shows the tree, so the record
           rung has nothing for it to toggle. -->
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <Button
              {...tooltipProps}
              variant="ghost"
              size="icon-sm"
              class="{PAGE_PILL_ICON_BTN} @max-[30rem]/band:hidden"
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

    <!-- Both act on a pane, and a record has one: there is no smaller state to
         restore to, and the ✕ would be a second way out beside the chevron that
         leads this row. -->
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
