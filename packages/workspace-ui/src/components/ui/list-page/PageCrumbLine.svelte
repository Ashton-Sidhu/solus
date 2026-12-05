<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    PanelLeft as SidebarSimpleIcon,
    RotateCw as ArrowClockwiseIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { PAGE_SOFT_ICON_BTN } from "../../../lib/page-chrome";
  import { navPageSpec, type NavPage } from "../../../lib/page-nav";
  import { frameChrome } from "../../layout/frame-chrome.store.svelte";
  import { syncLabel } from "./list-page";

  interface Props {
    page: NavPage;
    pageLabel?: string;
    scope?: Snippet;
    trailingCrumb?: string;
    trail?: Snippet;
    actions?: Snippet;
    onRefresh?: () => void;
    refreshing?: boolean;
    syncedAt?: number | null;
    syncFromCache?: boolean;
    onClose?: () => void;
  }
  let {
    page,
    pageLabel,
    scope,
    trailingCrumb,
    trail,
    actions,
    onRefresh,
    refreshing = false,
    syncedAt = null,
    syncFromCache = false,
    onClose,
  }: Props = $props();

  let now = $state(Date.now());
  $effect(() => {
    if (!syncedAt) return;
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });
  const syncText = $derived(syncLabel(syncedAt, now, syncFromCache));

  const hasWindowActions = $derived(!!onClose);
  const pageTitle = $derived(pageLabel ?? navPageSpec(page).label);
</script>

<div class="flex w-full min-w-0 items-center gap-2 text-workspace-chrome">
  {#if frameChrome.openNavigationDrawer}
    <button
      type="button"
      class="relative -ml-1.5 hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-foreground active:bg-[var(--wash-2)] @max-[30rem]/pane:flex [-webkit-tap-highlight-color:transparent]"
      onclick={frameChrome.openNavigationDrawer}
      aria-label="Open navigation"
    >
      <SidebarSimpleIcon size={19} />
      {#if frameChrome.navigationHasUnseen}
        <span
          class="absolute top-1.5 right-1.5 size-[7px] rounded-full bg-primary shadow-[0_0_0_2px_var(--background)]"
          aria-hidden="true"
        ></span>
      {/if}
    </button>
  {/if}

  <nav
    class="flex min-w-0 shrink items-center gap-0.5 @max-[30rem]/pane:flex-1 @max-[30rem]/pane:gap-2"
    aria-label="Location"
  >
    <h1
      class="min-w-0 shrink truncate px-2.5 text-[length:calc(var(--text-workspace-chrome)+2px)] font-semibold tracking-[-0.013em] @max-[30rem]/pane:flex-1 @max-[30rem]/pane:px-1.5 @max-[30rem]/pane:text-[18px] @max-[30rem]/pane:tracking-[-0.014em]"
      title={pageTitle}
    >
      {pageTitle}
    </h1>
    {#if scope}{@render scope()}{/if}
    {#if trailingCrumb}
      <span
        class="shrink-0 px-px text-[15px] text-muted-foreground opacity-30"
        aria-hidden="true">/</span
      >
      <span
        class="min-w-0 truncate px-2.5 text-[length:calc(var(--text-workspace-chrome)+2px)] text-muted-foreground"
        title={trailingCrumb}>{trailingCrumb}</span
      >
    {/if}
    {#if trail}
      <span
        class="shrink-0 px-px text-[15px] text-muted-foreground opacity-30"
        aria-hidden="true">/</span
      >
      {@render trail()}
    {/if}
  </nav>

  <span class="min-w-2 flex-1 @max-[30rem]/pane:hidden" aria-hidden="true"></span>

  {#if onRefresh}
    <button
      type="button"
      class="flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent pr-[9px] pl-[7px] text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      onclick={onRefresh}
      disabled={refreshing}
      aria-label={refreshing ? "Refreshing" : "Refresh"}
      title={refreshing ? "Refreshing…" : "Refresh"}
    >
      <ArrowClockwiseIcon
        size={12}
        class="shrink-0 {refreshing
          ? 'animate-spin [animation-duration:0.9s] motion-reduce:animate-none'
          : ''}"
      />
      {#if !refreshing}
        <span class="text-chrome-shelf whitespace-nowrap @max-[34rem]:hidden"
          >{syncText}</span
        >
      {/if}
    </button>
  {/if}

  {#if actions}{@render actions()}{/if}

  {#if hasWindowActions}
    <span
      class="mx-1 h-4 w-px shrink-0 bg-[color-mix(in_oklch,var(--foreground)_12%,transparent)] @max-[30rem]/pane:hidden"
      aria-hidden="true"
    ></span>
  {/if}

  {#if onClose}
    <span class="contents @max-[30rem]/pane:hidden">
      <button
        type="button"
        class={PAGE_SOFT_ICON_BTN}
        onclick={onClose}
        aria-label="Close"
      >
        <XIcon size={16} strokeWidth={1.5} />
      </button>
    </span>
  {/if}
</div>
