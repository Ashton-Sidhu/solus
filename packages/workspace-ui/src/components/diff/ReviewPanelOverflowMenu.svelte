<script lang="ts">
  import {
    Columns2 as ColumnsIcon,
    Ellipsis as DotsThreeIcon,
    Highlighter as HighlighterIcon,
    PenLine as RewriteIcon,
    RotateCw as ArrowClockwiseIcon,
    Rows3 as StackedIcon,
    Shrink as ArrowsInLineVerticalIcon,
    Expand as ArrowsOutLineVerticalIcon,
  } from "@lucide/svelte";
  import type { ReviewView } from "../../contexts/workspace/routing/route-registry";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { GuideHeaderActions } from "./lib/review-header";

  let {
    view,
    diffStyle,
    onSetStyle,
    tokenHighlight,
    onToggleTokenHighlight,
    allCollapsed,
    onToggleCollapseAll,
    onRefresh,
    refreshing,
    hasFiles,
    guide,
  }: {
    view: ReviewView;
    diffStyle: "unified" | "split";
    onSetStyle: (style: "unified" | "split") => void;
    tokenHighlight: boolean;
    onToggleTokenHighlight: () => void;
    allCollapsed: boolean;
    onToggleCollapseAll: () => void;
    onRefresh?: () => void;
    refreshing: boolean;
    hasFiles: boolean;
    guide?: GuideHeaderActions;
  } = $props();

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  const showsGuideRow = $derived(view === "guide" && !!guide?.present);
  const flagsStale = $derived(showsGuideRow && !!guide?.stale);
  const hasItems = $derived(
    view === "diff" ||
      (showsGuideRow && !!guide) ||
      !!onRefresh,
  );

  const heading = $derived(
    view === "map" ? "Change map" : view === "guide" ? "Walkthrough" : view === "lens" ? "Lens" : "Diff view",
  );

  const styleOptions = [
    { value: "unified" as const, label: "Unified", icon: StackedIcon },
    { value: "split" as const, label: "Split", icon: ColumnsIcon },
  ];
</script>

{#if hasItems}
  <Button
    bind:ref={triggerEl}
    variant="ghost"
    size="icon-sm"
    class="{PAGE_PILL_ICON_BTN} relative"
    aria-label={flagsStale ? "More review options — new commits since guide" : "More review options"}
    aria-haspopup="menu"
    aria-expanded={open}
    title={flagsStale ? "New commits since guide" : "More options"}
    onclick={() => (open = !open)}
  >
    <DotsThreeIcon strokeWidth={1.5} class="size-4" />
    {#if flagsStale}
      <span
        class="absolute top-[0.1875rem] right-[0.1875rem] size-[0.3125rem] rounded-full bg-primary"
        aria-hidden="true"
      ></span>
    {/if}
  </Button>

  <DropdownMenu.Root bind:open>
  <DropdownMenu.Content
    customAnchor={triggerEl}
    side="bottom"
    align="end"
    sideOffset={6}
    class="w-[min(18rem,calc(100vw-2rem))]"
  >
    <DropdownMenu.Label>{heading}</DropdownMenu.Label>

    {#if view === "diff"}
      <DropdownMenu.RadioGroup value={diffStyle}>
        {#each styleOptions as option (option.value)}
          <DropdownMenu.RadioItem
            value={option.value}
            onSelect={() => onSetStyle(option.value)}
          >
            <option.icon size={14} />
            <span class="whitespace-nowrap">{option.label}</span>
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>

      {#if onRefresh || hasFiles}
        <DropdownMenu.Separator />
      {/if}
    {/if}

    {#if showsGuideRow && guide}
      <DropdownMenu.Item
        disabled={guide.regenerating}
        onSelect={() => guide.onRegenerate()}
      >
        <RewriteIcon size={14} />
        <span class="whitespace-nowrap">
          {guide.regenerating ? "Regenerating…" : "Regenerate guide"}
        </span>
        {#if guide.stale && !guide.regenerating}
          <span class="ml-auto size-[0.3125rem] shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
        {/if}
      </DropdownMenu.Item>
    {/if}

    {#if onRefresh}
      <DropdownMenu.Item disabled={refreshing} onSelect={onRefresh}>
        <ArrowClockwiseIcon size={14} class={refreshing ? "animate-spin [animation-duration:0.8s]" : ""} />
        <span class="whitespace-nowrap">{refreshing ? "Refreshing…" : "Refresh diff"}</span>
        <DropdownMenu.Shortcut>{comboHint("diff-panel.refresh")}</DropdownMenu.Shortcut>
      </DropdownMenu.Item>
    {/if}

    {#if view === "diff" && hasFiles}
      <DropdownMenu.Item onSelect={onToggleCollapseAll}>
        {#if allCollapsed}
          <ArrowsOutLineVerticalIcon size={14} />
          <span class="whitespace-nowrap">Expand all files</span>
        {:else}
          <ArrowsInLineVerticalIcon size={14} />
          <span class="whitespace-nowrap">Collapse all files</span>
        {/if}
      </DropdownMenu.Item>

      <DropdownMenu.Item onSelect={onToggleTokenHighlight}>
        <HighlighterIcon size={14} />
        <span class="whitespace-nowrap">
          {tokenHighlight ? "Turn off token highlighting" : "Turn on token highlighting"}
        </span>
        <DropdownMenu.Shortcut>{comboHint("diff-panel.toggle-token-hl")}</DropdownMenu.Shortcut>
      </DropdownMenu.Item>
    {/if}
  </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
