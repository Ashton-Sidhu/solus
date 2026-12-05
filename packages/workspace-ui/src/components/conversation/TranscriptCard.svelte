<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    ArrowUpRight as ArrowUpRightIcon,
    ChevronDown as CaretDownIcon,
    Ellipsis as EllipsisIcon,
    PanelRight as PanelRightIcon,
  } from "@lucide/svelte";
  import { mergeProps } from "bits-ui";
  import * as Popover from "../ui/popover";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { isNestedInteractive } from "./lib/transcript-card";
  import TranscriptCardAction from "./TranscriptCardAction.svelte";

  interface Props {
    title: string;
    type?: string;
    target?: string;
    variant?: "quiet" | "attention";
    open?: boolean;
    failed?: boolean;
    waiting?: boolean;
    superseded?: boolean;
    expanded?: boolean;
    actionLabel?: string;
    actionFilled?: boolean;
    ariaLabel?: string;
    secondaryActionLabel?: string;
    glyphClass?: string;
    bodyLayout?: "prose" | "media" | "player" | "rows" | "steps";
    skipMotion?: boolean;
    class?: string;
    "data-testid"?: string;
    onOpen?: () => void;
    onOpenSecondary?: () => void;
    glyph?: Snippet;
    rail?: Snippet;
    actions?: Snippet;
    actionsOnCardLine?: boolean;
    menu?: Snippet;
    body?: Snippet;
  }

  let {
    title,
    type,
    target,
    variant = "quiet",
    open = false,
    failed = false,
    waiting = false,
    superseded = false,
    expanded,
    actionLabel,
    actionFilled = false,
    ariaLabel,
    secondaryActionLabel = "Open in side pane",
    glyphClass = "",
    bodyLayout = "prose",
    skipMotion = false,
    class: extraClass = "",
    "data-testid": dataTestId,
    onOpen,
    onOpenSecondary,
    glyph,
    rail,
    actions,
    actionsOnCardLine = false,
    menu,
    body,
  }: Props = $props();

  let menuOpen = $state(false);
  const isClickable = $derived(!!onOpen);
  const isDisclosure = $derived(expanded !== undefined);
  const showBody = $derived(!!body && expanded !== false);
  const actionsInHeader = $derived(
    !showBody || actionsOnCardLine || bodyLayout === "media" || bodyLayout === "player",
  );
  const directSplitAction = $derived(menu ? undefined : onOpenSecondary);
  const openAsIcon = $derived(!!onOpenSecondary && !actionFilled);
  const endsInButton = $derived(
    !!(actionLabel || menu || onOpenSecondary || actions || isDisclosure),
  );

  function handleClick(e: MouseEvent) {
    if (!onOpen || isNestedInteractive(e.target, e.currentTarget)) return;
    if ((e.metaKey || e.ctrlKey) && onOpenSecondary) {
      onOpenSecondary();
      return;
    }
    onOpen();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!onOpen || isNestedInteractive(e.target, e.currentTarget)) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onOpen();
  }

  function handleMenuCloseAutoFocus(event: Event) {
    event.preventDefault();
    requestInputFocus();
  }
</script>

<div class="py-1 {skipMotion ? '' : 'animate-msg-in-side'}">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="tx-card {extraClass}"
    class:is-clickable={isClickable}
    class:is-attention={variant === "attention"}
    class:is-open={open}
    class:is-failed={failed}
    class:is-waiting={waiting}
    class:is-superseded={superseded}
    data-testid={dataTestId}
    role={isClickable ? "button" : undefined}
    tabindex={isClickable ? 0 : undefined}
    aria-label={isClickable ? (ariaLabel ?? title) : undefined}
    aria-expanded={isClickable && isDisclosure ? expanded : undefined}
    onclick={handleClick}
    onkeydown={handleKeydown}
  >
    <div class="tx-card__head" class:ends-in-button={endsInButton}>
      {#if glyph}
        <span class="tx-card__glyph {glyphClass}">{@render glyph()}</span>
      {/if}
      <span class="tx-card__title truncate">{title}</span>
      {#if type}
        <span class="tx-card__type">{type}</span>
      {/if}
      {#if target}
        <span class="tx-card__target min-w-0 truncate">{target}</span>
      {/if}
      <span class="flex-1"></span>
      {#if rail}
        <span class="tx-card__rail">{@render rail()}</span>
      {/if}
      {#if actionsInHeader}{@render cardActions(true)}{:else if menu}{@render cardMenu(menu)}{/if}
      {#if isDisclosure}
        <span class="tx-card-action is-icon" aria-hidden="true">
          <CaretDownIcon
            size={13}
            class="transition-transform duration-150 ease-(--ease-premium) {expanded
              ? ''
              : '-rotate-90'}"
          />
        </span>
      {/if}
    </div>
    {#if showBody && body}
      <div
        class="tx-card__body"
        class:is-prose={bodyLayout === "prose"}
        class:is-media={bodyLayout === "media"}
        class:is-player={bodyLayout === "player"}
        class:is-rows={bodyLayout === "rows"}
        class:is-steps={bodyLayout === "steps"}
      >
        {@render body()}
      </div>
    {/if}
    {#if !actionsInHeader && (actions || directSplitAction || (actionLabel && onOpen))}
      <div class="flex flex-wrap items-center justify-end gap-1 px-(--tx-card-pad-r) pb-2">
        {@render cardActions(false)}
      </div>
    {/if}
  </div>
</div>

{#snippet cardActions(withMenu: boolean)}
  {#if actions || directSplitAction || actionLabel || (withMenu && menu)}
    <div
      class="flex items-center justify-end gap-1 {withMenu
        ? 'shrink-0'
        : 'min-w-0 flex-wrap'}"
    >
      {#if actions}{@render actions()}{/if}
      {#if withMenu && menu}{@render cardMenu(menu)}{/if}
      {#if directSplitAction}
        <TranscriptCardAction
          kind="icon"
          label={secondaryActionLabel}
          onclick={directSplitAction}
        >
          <PanelRightIcon size={14} strokeWidth={1.5} />
        </TranscriptCardAction>
      {/if}
      {#if actionLabel && onOpen}
        {#if openAsIcon}
          <TranscriptCardAction kind="icon" label={actionLabel} onclick={onOpen}>
            <ArrowUpRightIcon size={14} strokeWidth={1.5} />
          </TranscriptCardAction>
        {:else}
          <TranscriptCardAction
            kind={actionFilled ? "filled" : "primary"}
            onclick={onOpen}>{actionLabel}</TranscriptCardAction
          >
        {/if}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet cardMenu(content: Snippet)}
  <Popover.Root bind:open={menuOpen}>
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          {...mergeProps(props, {
            onclick: (e: MouseEvent) => e.stopPropagation(),
          })}
          type="button"
          class="tx-card-action is-icon"
          aria-label="More actions"
          title="More actions"
        >
          <EllipsisIcon size={14} strokeWidth={1.5} />
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      align="end"
      sideOffset={6}
      class="w-auto min-w-44 gap-0.5 p-1"
      onCloseAutoFocus={handleMenuCloseAutoFocus}
    >
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="flex flex-col gap-0.5" onclick={(e) => e.stopPropagation()}>
        {#if onOpenSecondary}
          <TranscriptCardAction
            kind="item"
            onclick={() => {
              menuOpen = false;
              onOpenSecondary?.();
            }}
          >
            <PanelRightIcon size={14} strokeWidth={1.5} />
            Open in split view
          </TranscriptCardAction>
        {/if}
        {@render content()}
      </div>
    </Popover.Content>
  </Popover.Root>
{/snippet}

<style>
  .tx-card {
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--tx-card-radius);
    background: var(--solus-tx-card-bg);
    box-shadow: var(--solus-tx-quiet-shadow);
    transition:
      transform var(--duration-quick) var(--ease-premium),
      box-shadow var(--duration-quick) var(--ease-premium),
      opacity var(--duration-quick) var(--ease-premium);
  }

  .tx-card.is-clickable {
    cursor: pointer;
  }

  .tx-card.is-clickable:not(.is-open):hover:not(:has(:is(a, button, input, textarea, select, [role="button"]):hover)) {
    box-shadow: var(--solus-tx-quiet-shadow-hover);
  }

  .tx-card.is-clickable:active:not(:has(:is(a, button, input, textarea, select, [role="button"]):active)) {
    transform: scale(0.996);
  }

  .tx-card:focus-visible {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: 0.125rem;
  }

  .tx-card.is-attention {
    box-shadow: var(--solus-tx-attention-shadow);
  }

  .tx-card.is-failed {
    box-shadow:
      0 0 0 0.03125rem color-mix(in oklch, var(--destructive) 26%, transparent),
      0 0.0625rem 0.125rem rgba(60, 45, 30, 0.04);
  }

  .tx-card.is-waiting {
    box-shadow:
      inset 0 0 0 0.0625rem color-mix(in oklch, var(--chart-2) 40%, transparent),
      var(--solus-tx-quiet-shadow);
  }

  .tx-card.is-open {
    box-shadow:
      0 0 0 0.0625rem color-mix(in oklch, var(--solus-accent) 34%, transparent),
      0 0 0 0.25rem color-mix(in oklch, var(--solus-accent) 9%, transparent);
  }

  .tx-card.is-superseded {
    opacity: 0.85;
  }

  .tx-card.is-superseded:hover {
    opacity: 1;
  }

  .tx-card__head {
    display: flex;
    min-width: 0;
    height: var(--tx-card-head);
    flex-shrink: 0;
    align-items: center;
    gap: var(--tx-card-gap);
    padding: 0 var(--tx-card-pad-l);
  }

  .tx-card__head.ends-in-button {
    padding-right: var(--tx-card-pad-r);
  }

  .tx-card__glyph {
    --activity-icon-size: 0.75rem;
    display: inline-flex;
    min-width: var(--tx-card-glyph);
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    color: var(--muted-foreground);
  }

  .tx-card__glyph :global(svg) {
    width: 0.8125rem;
    height: 0.8125rem;
  }

  :global(.tx-card__glyph.is-done) {
    color: color-mix(in oklch, var(--chart-3) 70%, var(--foreground));
  }

  :global(.tx-card__glyph.is-failed) {
    color: color-mix(in oklch, var(--destructive) 70%, var(--foreground));
  }

  :global(.tx-card__glyph.is-artifact) {
    color: var(--primary);
  }

  .tx-card__title {
    min-width: 0;
    font-size: var(--text-activity-label);
    font-weight: 500;
    color: var(--solus-text-primary);
  }

  .tx-card__type {
    flex-shrink: 0;
    white-space: nowrap;
    font-size: var(--text-activity-label);
    color: var(--muted-foreground);
  }

  .tx-card__target {
    font-size: var(--text-tool-step);
    color: var(--muted-foreground);
  }

  .tx-card__rail {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    white-space: nowrap;
    font-size: var(--text-transcript-meta);
    font-variant-numeric: tabular-nums;
    color: color-mix(in oklch, var(--muted-foreground) 70%, transparent);
  }

  .tx-card__body.is-prose {
    padding: 0.125rem var(--tx-card-pad-l) 0.75rem var(--tx-card-body-indent);
    font-size: var(--text-activity-label);
    line-height: 1.55;
    color: var(--solus-text-primary);
  }

  .tx-card__body.is-media {
    max-height: 9.375rem;
    overflow: hidden;
    border-top: 0.03125rem solid var(--solus-tx-divider);
  }

  .tx-card__body.is-player {
    padding: 0 0.5rem 0.5rem;
  }

  .tx-card__body.is-rows {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    padding: 0.25rem;
  }

  .tx-card__body.is-steps {
    padding: 0.25rem var(--tx-card-pad-l) 0.875rem;
  }

  .tx-card__body.is-rows::before {
    content: "";
    height: 0.03125rem;
    margin: -0.25rem var(--tx-card-pad-l) 0.1875rem;
    background: var(--solus-tx-divider);
  }
</style>
