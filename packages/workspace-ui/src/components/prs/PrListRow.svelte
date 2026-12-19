<script lang="ts">
  import type { PullRequest as StoredPullRequest } from "../../contexts/prs/pull-request.svelte";
  import type { Snippet } from "svelte";
  import ListAvatar from "../ui/list-page/ListAvatar.svelte";
  import ListChip from "../ui/list-page/ListChip.svelte";
  import { TriangleAlert } from "@lucide/svelte";
  import { compactCount } from "../ui/list-page/list-page";
  import LabelChip from "../ui/labels/LabelChip.svelte";
  import PrChecksChip from "./PrChecksChip.svelte";
  import { PR_LIST_ROW_HEIGHT, prStatusGlyph, type PrRowSpec } from "./lib/prs-list-view";
  import { PR_ADDITIONS_TONE, PR_DELETIONS_TONE } from "./lib/pr-row-styles";
  import { TouchLongPress } from "../../lib/touch-long-press";
  import type { ChangeBreakdownPart } from "@solus/client-core/change-breakdown";
  import type { PrChecksSummary } from "@solus/contracts/checks-types";
  import * as TooltipUI from "../ui/tooltip";
  import { ChangeBreakdown } from "../ui/change-breakdown";

  interface Props {
    row: PrRowSpec;
    stored: StoredPullRequest | null;
    selected?: boolean;
    onSelect?: () => void;
    onContextMenu?: (event: MouseEvent) => void;
    leading?: Snippet;
    stack?: Snippet;
    actions?: Snippet;
    breakdown?: readonly ChangeBreakdownPart[];
    onWantBreakdown?: () => void;
    checksSummary?: PrChecksSummary;
    checksLoadFailed?: boolean;
    headSha?: string | null;
    onWantChecks?: () => void;
    onRest?: () => void;
    onLeave?: () => void;
  }
  let {
    row,
    stored,
    selected = false,
    onSelect,
    onContextMenu,
    leading,
    stack,
    actions,
    breakdown = [],
    onWantBreakdown,
    checksSummary,
    checksLoadFailed = false,
    headSha = null,
    onWantChecks,
    onRest,
    onLeave,
  }: Props = $props();

  const longPress = new TouchLongPress((event) => onContextMenu?.(event));

  let visible = $state(false);
  function observeRow(node: HTMLElement) {
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }
  $effect(() => {
    if (visible && stored?.listSummary) void stored.loadListStat();
  });
  const churn = $derived(row.churn ?? (stored && stored.headSha === headSha ? stored.listStat : undefined));
  const glyph = $derived(prStatusGlyph(row.status));
  const author = $derived(row.people[0] ?? null);
</script>

{#snippet dot()}
  <span class="shrink-0 text-muted-foreground/50" aria-hidden="true">·</span>
{/snippet}

<div
  use:observeRow
  style:height="{PR_LIST_ROW_HEIGHT}px"
  class="group flex w-full items-center rounded-lg px-3 transition-colors duration-150 {selected
    ? 'bg-[var(--wash-2)]'
    : 'hover:bg-[var(--wash-1)]'}"
  data-selected={selected}
  oncontextmenu={onContextMenu}
  onpointerdown={(event) => longPress.start(event)}
  onpointerup={() => longPress.cancel()}
  onpointercancel={() => longPress.cancel()}
  onpointermove={() => longPress.cancel()}
  onpointerenter={(event) => {
    if (event.pointerType !== "touch") onRest?.();
  }}
  onpointerleave={() => onLeave?.()}
  onfocusin={() => onRest?.()}
  onfocusout={() => onLeave?.()}
  role="group"
>
  {#if leading}{@render leading()}{/if}

  <button
    type="button"
    class="@container/pr-row flex h-full min-w-0 flex-1 cursor-pointer items-center overflow-hidden border-0 bg-transparent p-0 text-left focus-visible:outline-none"
    onclick={() => {
      if (!longPress.consumeClick()) onSelect?.();
    }}
    data-list-row
  >
    <span class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 @min-[26rem]/pr-row:gap-x-3">
      <span
        class="relative flex size-4 items-center justify-center {glyph.toneClass}"
        role="img"
        aria-label={row.conflictLabel ? `${glyph.label}, ${row.conflictLabel}` : glyph.label}
        title={row.conflictLabel ?? glyph.label}
      >
        <glyph.icon size={16} />
        {#if row.conflictLabel}
          <TriangleAlert size={11} class="absolute -right-1 -bottom-1 text-(--solus-danger)" aria-hidden="true" />
        {/if}
      </span>

      <span class="truncate text-sm font-medium text-foreground" title={row.title}>
        {row.title}
      </span>

      <span class="flex shrink-0 items-center justify-end gap-2 text-xs">
        {#each row.chips.filter((chip) => chip.iconOnly) as chip (chip.label)}
          <ListChip {chip} />
        {/each}
        {#if churn && (churn.additions || churn.deletions)}
          <TooltipUI.Root>
            <TooltipUI.Trigger>
              {#snippet child({ props: tooltipProps })}
                <span
                  {...tooltipProps}
                  class="flex gap-1 text-[11px] whitespace-nowrap tabular-nums"
                  onpointerenter={() => onWantBreakdown?.()}
                >
                  <span class={PR_ADDITIONS_TONE}>+{compactCount(churn.additions)}</span>
                  <span class={PR_DELETIONS_TONE}>−{compactCount(churn.deletions)}</span>
                </span>
              {/snippet}
            </TooltipUI.Trigger>
            {#if breakdown.length > 0}
              <TooltipUI.Content side="bottom">
                <ChangeBreakdown parts={breakdown} total={churn} />
              </TooltipUI.Content>
            {/if}
          </TooltipUI.Root>
        {/if}
      </span>

      <span class="col-start-2 col-end-4 flex min-w-0 items-center gap-2 text-xs whitespace-nowrap text-muted-foreground @min-[26rem]/pr-row:gap-3">
        <span class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <span class="shrink-0 tabular-nums">{row.ident}</span>
          {@render dot()}
          <span class="truncate @min-[26rem]/pr-row:hidden" title={row.repo}>{row.project ?? row.repoName}</span>
          <span class="hidden max-w-[65%] shrink-0 truncate @min-[26rem]/pr-row:inline" title={row.repo}>{row.project ?? row.repo}</span>
          {#if author}
            <span class="hidden min-w-0 items-center gap-1.5 @min-[26rem]/pr-row:flex">
              {@render dot()}
              <ListAvatar person={author} size={19} />
              <span class="truncate">{author.name ?? author.id}</span>
            </span>
          {/if}
          {#each row.chips.filter((chip) => !chip.iconOnly) as chip (chip.label)}
            {@render dot()}
            <span class="flex shrink-0 items-center"><ListChip {chip} /></span>
          {/each}
          {#if row.labels.length > 0}
            <span class="hidden min-w-0 items-center gap-1 overflow-hidden @min-[32rem]/pr-row:flex">
              {@render dot()}
              {#each row.labels as label (label.name)}
                <LabelChip label={label.name} color={label.color} class="h-4 shrink-0 px-1.5 text-[10px] leading-4" />
              {/each}
              {#if row.moreLabels > 0}
                <span class="shrink-0 text-[10px] tabular-nums">+{row.moreLabels}</span>
              {/if}
            </span>
          {/if}
        </span>

        <span class="flex max-w-[68%] min-w-0 shrink-0 items-center gap-2 @min-[26rem]/pr-row:max-w-[60%] @min-[26rem]/pr-row:gap-3">
          {#if row.readiness}
            {#if "state" in row.readiness}
              <PrChecksChip
                variant="row"
                rowChecks={row.readiness}
                summary={checksSummary}
                loadFailed={checksLoadFailed}
                {headSha}
                onOpen={onWantChecks}
              />
            {:else}
              <span class="flex min-w-0 items-center gap-1" title={row.readiness.label}>
                <row.readiness.icon size={13} class="shrink-0 {row.readiness.toneClass}" aria-hidden="true" />
                <span class="truncate">{row.readiness.label}</span>
              </span>
            {/if}
          {/if}
          <span class="shrink-0 text-[11px] whitespace-nowrap tabular-nums" title={row.timeTitle}>
            <span class="@min-[26rem]/pr-row:hidden">{row.time}</span>
            <span class="hidden @min-[26rem]/pr-row:inline">{row.updated}</span>
          </span>
        </span>
      </span>
    </span>
  </button>

  {#if stack}{@render stack()}{/if}
  {#if actions}{@render actions()}{/if}
</div>
