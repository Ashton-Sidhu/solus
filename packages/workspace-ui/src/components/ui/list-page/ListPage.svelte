<script lang="ts">
  import type { Snippet } from "svelte";
  import { Plus as PlusIcon } from "@lucide/svelte";
  import type { NavPage } from "../../../lib/page-nav";
  import PageCrumbLine from "./PageCrumbLine.svelte";

  interface Props {
    page: NavPage;
    title?: string;
    onRefresh?: () => void;
    refreshing?: boolean;
    syncedAt?: number | null;
    syncFromCache?: boolean;
    primaryAction?: { compact?: boolean; label: string; shortcut?: string; run: () => void };
    onClose?: () => void;
    actions?: Snippet;
    scopes?: Snippet;
    filters?: Snippet;
    toolbarFilters?: boolean;
    children: Snippet;
    scrollEl?: HTMLDivElement | null;
    contentOwnsScroll?: boolean;
    contentHeight?: number;
    split?: boolean;
    hideHeader?: boolean;
    chromeHead?: boolean;
    wrapFilters?: boolean;
    condensed?: boolean;
    condensedCrumbs?: Snippet;
  }
  let {
    page,
    title,
    onRefresh,
    refreshing = false,
    syncedAt = null,
    syncFromCache = false,
    primaryAction,
    onClose,
    actions,
    scopes,
    filters,
    toolbarFilters = false,
    children,
    scrollEl = $bindable(null),
    contentOwnsScroll = false,
    contentHeight = $bindable(0),
    split = false,
    hideHeader = false,
    chromeHead = false,
    wrapFilters = false,
    condensed = false,
    condensedCrumbs,
  }: Props = $props();

  const headPad = $derived(
    split
      ? "pt-[26px]"
      : "pt-[42px]",
  );
</script>

<div
  class="text-chrome-dense relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground {wrapFilters
    ? '@container/listpage'
    : ''}"
>
  <div
    class="mx-auto flex min-h-0 w-full flex-1 flex-col {split
      ? 'px-[18px]'
      : 'max-w-[72rem] px-8 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4'} {hideHeader
      ? split
        ? 'pt-[max(26px,var(--solus-page-top-inset,0px))]'
        : 'pt-[max(42px,var(--solus-page-top-inset,0px))]'
      : ''}"
  >
    {#if !hideHeader}
      <div
        class={chromeHead
          ? "workspace-titlebar mb-2 flex h-(--solus-chrome-row-h,2.75rem) shrink-0 items-center pl-[max(0px,calc(var(--solus-chrome-lead-inset,0px)-18px))]"
          : `workspace-titlebar box-content flex h-[31px] shrink-0 items-center pointer-coarse:h-9 @max-[30rem]/pane:h-11! @max-[30rem]/pane:pb-2.5! ${headPad} ${split
 ? 'pb-[11px]'
 : 'pb-[13px]'}`}
      >
        <PageCrumbLine
          {page}
          pageLabel={title}
          trail={condensed ? condensedCrumbs : undefined}
          {actions}
          {onRefresh}
          {refreshing}
          {syncedAt}
          {syncFromCache}
          {onClose}
        />
      </div>
    {/if}

    {#if scopes}
      <div class="shrink-0 pb-2.5 {condensed && !hideHeader ? 'hidden' : ''}">{@render scopes()}</div>
    {/if}

    {#if filters || primaryAction}
      <div
        class="box-content shrink-0 items-center gap-2 {condensed && !hideHeader ? 'hidden' : 'flex'} {split || toolbarFilters
          ? 'h-8 pb-[14px]'
          : 'h-[30px] pb-[14px]'} {wrapFilters
          ? '@max-[32rem]/listpage:h-auto! @max-[32rem]/listpage:flex-wrap'
          : ''} @max-[30rem]/pane:h-auto! @max-[30rem]/pane:flex-wrap @max-[30rem]/pane:gap-y-2.5 @max-[30rem]/pane:pb-3"
      >
        {#if filters}{@render filters()}{:else}<span class="flex-1"></span>{/if}

        {#if primaryAction}
          {#if filters && !primaryAction.compact}
          <span
            class="mx-0.5 h-[18px] w-px shrink-0 bg-[color-mix(in_oklch,var(--foreground)_12%,transparent)] @max-[30rem]/pane:hidden"
            aria-hidden="true"
          ></span>
          {/if}
          <button
            type="button"
            class={primaryAction.compact
              ? "flex h-[30px] shrink-0 cursor-pointer items-center gap-[5px] rounded-lg border-0 bg-foreground px-2.5 text-workspace-chrome font-medium text-background hover:opacity-85 @max-[30rem]/pane:order-2 @max-[30rem]/pane:ml-auto"
              : "flex h-8 shrink-0 cursor-pointer items-center gap-[7px] rounded-lg border-0 bg-primary px-[13px] text-workspace-chrome font-medium text-primary-foreground shadow-[0_1px_2px_rgba(24,20,16,.14)] transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--primary)_90%,black)] @max-[30rem]/pane:order-2 @max-[30rem]/pane:ml-auto @max-[30rem]/pane:h-10 @max-[30rem]/pane:rounded-full"}
            onclick={primaryAction.run}
          >
            <PlusIcon size={primaryAction.compact ? 14 : 16} weight="bold" class="shrink-0" />
            {primaryAction.label}
            {#if primaryAction.shortcut}
              <span class="text-xs opacity-80 @max-[30rem]/pane:hidden"
                >{primaryAction.shortcut}</span
              >
            {/if}
          </button>
        {/if}
      </div>
    {/if}

    <div
      bind:this={scrollEl}
      bind:clientHeight={contentHeight}
      class="min-h-0 flex-1 {contentOwnsScroll
 ? 'overflow-hidden'
 : 'overflow-y-auto overscroll-y-contain pb-5 [scrollbar-width:none] [&::-webkit-scrollbar]:w-0'}"
    >
      {@render children()}
    </div>
  </div>
</div>
