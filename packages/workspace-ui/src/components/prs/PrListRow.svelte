<script lang="ts">
  import type { Snippet } from "svelte";
  import ListAvatar from "../ui/list-page/ListAvatar.svelte";
  import ListChip from "../ui/list-page/ListChip.svelte";
  import { UserCheck as UserCheckIcon, TriangleAlert } from "@lucide/svelte";
  import { compactCount } from "../ui/list-page/list-page";
  import LabelChip from "../ui/labels/LabelChip.svelte";
  import PrChecksChip from "./PrChecksChip.svelte";
  import { prStatusGlyph, type PrRowSpec } from "./lib/prs-list-view";
  import {
    PR_ADDITIONS_TONE,
    PR_DELETIONS_TONE,
    PR_VERDICT_TONE,
  } from "./lib/pr-row-styles";
  import { TouchLongPress } from "../../lib/touch-long-press";
  import type { ChangeBreakdownPart } from "@solus/client-core/change-breakdown";
  import type { PrChecksSummary } from "@solus/contracts/checks-types";
  import * as TooltipUI from "../ui/tooltip";
  import { ChangeBreakdown } from "../ui/change-breakdown";
  import ReviewDecisionIcon from "../work/ReviewDecisionIcon.svelte";

  interface Props {
    row: PrRowSpec;
    split?: boolean;
    iconVerdict?: boolean;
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
    split = false,
    iconVerdict = false,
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

  const glyph = $derived(prStatusGlyph(row.status));
  const author = $derived(row.people[0] ?? null);
</script>

{#snippet dot()}
  <span class="shrink-0 text-muted-foreground/50" aria-hidden="true">·</span>
{/snippet}

<div
  class="group @container/pr-row flex w-full items-center rounded-lg px-3 transition-colors duration-150 {split ? 'h-[76px]' : 'h-[62px]'} {selected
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
    class="flex h-full min-w-0 flex-1 cursor-pointer items-center overflow-hidden border-0 bg-transparent p-0 text-left focus-visible:outline-none"
    onclick={() => {
      if (!longPress.consumeClick()) onSelect?.();
    }}
    data-list-row
  >
    <span class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
      <span
        class="relative flex size-4 items-center justify-center {glyph.toneClass}"
        role="img"
        aria-label={row.conflictLabel ? `${glyph.label}, ${row.conflictLabel}` : glyph.label}
        title={row.conflictLabel ?? glyph.label}
      >
        <glyph.icon size={16} />
        {#if row.conflictLabel}
          <TriangleAlert size={11} class="absolute -right-1 -bottom-1 text-red-600 dark:text-red-400" aria-hidden="true" />
        {/if}
      </span>

      <span class="truncate text-sm font-medium text-foreground" title={row.title}>
        {row.title}
      </span>

      <span class="flex shrink-0 items-center justify-end gap-2 text-xs">
        {#each row.chips.filter((chip) => chip.iconOnly) as chip (chip.label)}
          <ListChip {chip} />
        {/each}
        {#if row.verdict === "approved"}
          <span class="flex items-center {PR_VERDICT_TONE.approved}" role="img" aria-label="Approved" title="Approved">
            <UserCheckIcon size={14} />
          </span>
        {:else if row.verdict === "changes-requested" && iconVerdict}
          <span class="flex items-center" role="img" aria-label="Changes requested" title="Changes requested">
            <ReviewDecisionIcon decision="changes_requested" />
          </span>
        {:else if row.verdict === "changes-requested"}
          <span class="whitespace-nowrap {PR_VERDICT_TONE['changes-requested']}">Changes requested</span>
        {/if}
        {#if row.checks && row.checks.state !== "none"}
          <PrChecksChip
            variant="glyph"
            rowChecks={row.checks}
            summary={checksSummary}
            loadFailed={checksLoadFailed}
            {headSha}
            onOpen={onWantChecks}
          />
        {/if}
        {#if row.churn}
          {@const churn = row.churn}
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

      <span
        class="col-start-2 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs text-muted-foreground"
      >
        <span class="shrink-0 tabular-nums">{row.ident}</span>
        {@render dot()}
        <span class="shrink-0" title={row.repo}>{row.project ?? row.repo}</span>
        {#if author}
          {@render dot()}
          <span class="flex shrink-0 items-center gap-1.5">
            <ListAvatar person={author} size={19} />
            <span class="hidden @min-[26rem]/pr-row:inline">{author.name ?? author.id}</span>
          </span>
        {/if}
        {#each row.chips.filter((chip) => !chip.iconOnly) as chip (chip.label)}
          {@render dot()}
          <span class="flex shrink-0 items-center"><ListChip {chip} /></span>
        {/each}
        {#if row.labels.length > 0}
          <span class="hidden shrink-0 items-center gap-1 @min-[32rem]/pr-row:flex">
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

      <span
        class="hidden justify-self-end text-[11px] whitespace-nowrap text-muted-foreground tabular-nums @min-[22rem]/pr-row:inline"
        title={row.timeTitle}
      >
        {row.updated}
      </span>
    </span>
  </button>

  {#if stack}{@render stack()}{/if}
  {#if actions}{@render actions()}{/if}
</div>
