<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    ChevronLeft as CaretLeftIcon,
    ChevronRight as CaretRightIcon,
    Maximize2 as ArrowsOutIcon,
    Minimize2 as ArrowsInIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { NavPage } from "../../../lib/page-nav";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../../lib/page-chrome";
  import { Button } from "../button";
  import CopyButton from "../CopyButton.svelte";
  import ParentPageCrumb from "./ParentPageCrumb.svelte";
  import type { SubPageStepper, SubPageTrailSegment } from "./list-page";
  import {
    SUB_PAGE_CRUMB_BTN,
    SUB_PAGE_CRUMB_TEXT,
  } from "./sub-page-styles";
  import { underStrip } from "../lib/pane-strip";

  interface Props {
    page: NavPage;
    onOpenPage?: () => void;
    trail?: SubPageTrailSegment[];
    leaf?: string;
    leafTitle?: string;
    leafControl?: Snippet;
    copyText?: string;
    copyTitle?: string;
    actions?: Snippet;
    tools?: Snippet;
    stepper?: SubPageStepper;
    onToggleMaximize?: () => void;
    maximized?: boolean;
    maximizeLabel?: string;
    restoreLabel?: string;
    onClose?: () => void;
    closeLabel?: string;
    clearsWindowControls?: boolean;
    divided?: boolean;
  }

  let {
    page,
    onOpenPage,
    trail = [],
    leaf,
    leafTitle,
    leafControl,
    copyText,
    copyTitle = "Copy ID",
    actions,
    tools,
    stepper,
    onToggleMaximize,
    maximized = false,
    maximizeLabel = "Maximize",
    restoreLabel = "Restore",
    onClose,
    closeLabel = "Close (Esc)",
    clearsWindowControls = true,
    divided = true,
  }: Props = $props();

  const hasWindowControls = $derived(!!onToggleMaximize || !!onClose);
  const queueLabel = $derived(
    stepper?.position && stepper.total ? `${stepper.position} of ${stepper.total}` : "",
  );
  const hint = (key: string | undefined) => (key ? ` (${key})` : "");
  const isUnderStrip = underStrip();
</script>

<div
  class="workspace-titlebar flex {isUnderStrip()
    ? 'h-8 pointer-coarse:h-10'
    : 'h-(--solus-chrome-row-h,2.5rem)'} shrink-0 items-center gap-1.5 text-workspace-chrome @max-[30rem]/pane:h-14! @max-[30rem]/pane:pl-2! @max-[30rem]/pane:pr-2! {clearsWindowControls
    ? `${divided ? 'border-b border-[var(--hairline)]' : ''} pl-[max(1rem,var(--solus-chrome-lead-inset,0px))]`
    : 'pl-3'} {hasWindowControls
    ? 'pr-3.5'
    : 'pr-[max(0.875rem,var(--solus-pane-chrome-inset,0px))]'}"
>
  <nav class="flex min-w-0 shrink items-center" aria-label="Location">
    {#if clearsWindowControls}
    {#if onOpenPage}
      <ParentPageCrumb {page} onOpen={onOpenPage} />
    {/if}
    {#each trail as segment (segment.label)}
      {#if segment.onOpen}
        <button type="button" class={SUB_PAGE_CRUMB_BTN} onclick={segment.onOpen}>
          {segment.label}
        </button>
      {:else}
        <span class={SUB_PAGE_CRUMB_TEXT}>{segment.label}</span>
      {/if}
      <span
        class="shrink-0 px-[3px] text-muted-foreground opacity-30"
        aria-hidden="true">/</span
      >
    {/each}
    {/if}
    {#if leafControl}
      {@render leafControl()}
    {:else if leaf}
      <span
        class="flex h-7 min-w-0 max-w-48 items-center truncate rounded px-[7px] text-foreground pointer-coarse:h-9"
        title={leafTitle ?? leaf}>{leaf}</span
      >
    {/if}
    {#if copyText}
      <CopyButton text={copyText} title={copyTitle} iconOnly />
    {/if}
  </nav>

  <span class="min-w-2 flex-1" aria-hidden="true"></span>

  {#if actions}{@render actions()}{/if}

  {#if stepper}
    <div
      class="{PAGE_PILL_GROUP} @max-[30rem]/pane:hidden"
      role="group"
      aria-label="Step through {stepper.itemLabel}s"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        class={PAGE_PILL_ICON_BTN}
        onclick={() => stepper.onPrevious?.()}
        disabled={!stepper.onPrevious}
        title="Previous {stepper.itemLabel}{hint(stepper.previousHint)}"
        aria-label="Previous {stepper.itemLabel}"
      >
        <CaretLeftIcon class="size-4" strokeWidth={1.5} />
      </Button>
      {#if queueLabel}
        <span
          class="px-0.5 text-center tabular-nums whitespace-nowrap text-muted-foreground"
          title="{stepper.itemLabel} {queueLabel}">{queueLabel}</span
        >
      {/if}
      <Button
        variant="ghost"
        size="icon-sm"
        class={PAGE_PILL_ICON_BTN}
        onclick={() => stepper.onNext?.()}
        disabled={!stepper.onNext}
        title="Next {stepper.itemLabel}{hint(stepper.nextHint)}"
        aria-label="Next {stepper.itemLabel}"
      >
        <CaretRightIcon class="size-4" strokeWidth={1.5} />
      </Button>
    </div>
  {/if}

  {#if tools || hasWindowControls}
    <div
      class="{PAGE_PILL_GROUP} {tools ? '' : '@max-[30rem]/pane:hidden'}"
      role="group"
      aria-label="Actions"
    >
      {#if tools}{@render tools()}{/if}

      {#if onToggleMaximize}
        <Button
          variant="ghost"
          size="icon-sm"
          class="{PAGE_PILL_ICON_BTN} @max-[30rem]/pane:hidden"
          onclick={onToggleMaximize}
          title={maximized ? restoreLabel : maximizeLabel}
          aria-label={maximized ? restoreLabel : maximizeLabel}
          aria-pressed={maximized}
        >
          {#if maximized}
            <ArrowsInIcon class="size-4" strokeWidth={1.5} />
          {:else}
            <ArrowsOutIcon class="size-4" strokeWidth={1.5} />
          {/if}
        </Button>
      {/if}

      {#if onClose}
        <Button
          variant="ghost"
          size="icon-sm"
          class="{PAGE_PILL_ICON_BTN} @max-[30rem]/pane:hidden"
          onclick={onClose}
          title={closeLabel}
          aria-label={closeLabel}
        >
          <XIcon class="size-4" strokeWidth={1.5} />
        </Button>
      {/if}
    </div>
  {/if}
</div>
