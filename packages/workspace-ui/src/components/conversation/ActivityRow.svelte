<script lang="ts">
  import type { Snippet } from "svelte";
  import { pauseWhenOffscreen } from "./lib/visible-animation";

  interface Props {
    glyph: Snippet;
    label: Snippet;
    target?: Snippet;
    multilineTarget?: boolean;
    proseTarget?: boolean;
    foregroundTarget?: boolean;
    actions?: Snippet;
    rail?: Snippet;
    detail?: Snippet;
    strip?: Snippet;
    glyphClass?: string;
    stacked?: boolean;
    nested?: boolean;
    endAligned?: boolean;
    expanded?: boolean;
    onToggle?: () => void;
    onActivate?: (event: MouseEvent) => void;
    testid?: string;
  }

  let {
    glyph,
    label,
    target,
    multilineTarget = false,
    proseTarget = false,
    foregroundTarget = false,
    actions,
    rail,
    detail,
    strip,
    glyphClass = "",
    stacked = false,
    nested = false,
    endAligned = false,
    expanded = false,
    onToggle,
    onActivate,
    testid,
  }: Props = $props();
</script>

<div class="activity-block" class:is-end={endAligned} {@attach pauseWhenOffscreen}>
  <div
    class="activity-row"
    class:is-static={!onToggle && !onActivate}
    class:is-nested={nested}
    class:is-stacked={stacked}
    data-testid={testid}
  >
    <button
      type="button"
      class="activity-disclose"
      class:is-stacked={stacked}
      disabled={!onToggle && !onActivate}
      aria-expanded={onToggle ? expanded : undefined}
      onclick={onToggle ?? onActivate}
    >
      <span class="activity-glyph {glyphClass}">{@render glyph()}</span>
      <span class="activity-label min-w-0">{@render label()}</span>
      {#if target}
        <span class="activity-target {multilineTarget ? 'line-clamp-4 whitespace-normal' : 'truncate'}" class:is-prose={proseTarget} class:is-foreground={foregroundTarget} class:font-mono={!proseTarget}
          >{@render target()}</span
        >
      {:else}
        <span class="flex-1"></span>
      {/if}
    </button>

    {#if actions}{@render actions()}{/if}
    {#if rail}
      <span class="activity-rail font-mono shrink-0">{@render rail()}</span>
    {/if}
  </div>

  {#if strip}
    <div class="activity-strip">
      <span class="activity-glyph activity-strip-inset" aria-hidden="true">{@render glyph()}</span>
      {@render strip()}
    </div>
  {/if}
  {#if expanded && detail}
    <div class="activity-detail">{@render detail()}</div>
  {/if}
</div>

<style>
  .activity-block {
    display: flex;
    flex-direction: column;
  }

  .activity-row {
    --activity-icon-size: var(--text-activity-label);
    display: flex;
    width: calc(100% + 1.5rem);
    align-items: flex-start;
    gap: 0.625rem;
    margin-inline: -0.75rem;
    padding: 0.4375rem 0.75rem;
    border-radius: 9999px;
    transition:
      background var(--duration-quick) var(--ease-premium),
      box-shadow var(--duration-quick) var(--ease-premium);
  }

  .activity-row.is-nested {
    --activity-icon-size: var(--text-tool-step);
  }

  .activity-row.is-stacked {
    border-radius: 0.75rem;
  }

  .activity-block.is-end {
    align-items: flex-end;
  }

  .is-end .activity-row {
    width: auto;
    max-width: calc(100% + 1.5rem);
  }

  .is-end .activity-disclose,
  .is-end .activity-target {
    flex: 0 1 auto;
  }

  .activity-row:not(.is-static):hover {
    background: color-mix(in oklch, var(--foreground) 2.5%, transparent);
    box-shadow: inset 0 0 0 0.5px
      color-mix(in oklch, var(--foreground) 11%, transparent);
  }

  .activity-disclose {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 0.625rem;
    border: none;
    background: transparent;
    padding: 0;
    text-align: left;
    cursor: pointer;
  }

  .activity-disclose:disabled {
    cursor: default;
  }

  .activity-disclose.is-stacked {
    align-items: flex-start;
  }

  .activity-disclose:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border-medium);
    outline-offset: 0.25rem;
    border-radius: 0.25rem;
  }

  .activity-glyph {
    display: inline-flex;
    min-width: 1.375rem;
    height: 1.125rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: flex-start;
    gap: 0.3125rem;
    color: var(--muted-foreground);
  }

  .activity-glyph :global(svg) {
    width: var(--activity-icon-size);
    height: var(--activity-icon-size);
  }

  :global(.activity-glyph.is-destructive) {
    color: color-mix(in oklch, var(--destructive) 70%, var(--foreground));
  }

  .activity-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-activity-label);
    color: var(--muted-foreground);
  }

  .activity-row.is-nested .activity-label {
    font-size: var(--text-tool-step);
  }

  .activity-target {
    flex: 1 1 0;
    min-width: 0;
    font-size: var(--text-tool-step);
    color: var(--muted-foreground);
    opacity: 0.7;
    translate: 0 0.0625rem;
  }

  .activity-target:not(.is-prose) {
    margin-inline-start: -0.3125rem;
  }

  .activity-target.is-prose {
    translate: none;
  }

  .activity-target.is-foreground {
    color: var(--solus-text-primary);
    opacity: 1;
  }

  .activity-rail {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding-top: 0.0625rem;
    font-size: var(--text-transcript-meta);
    color: var(--muted-foreground);
    opacity: 0.55;
  }

  :global(.activity-rail-time) {
    display: inline-block;
    min-width: 2.375rem;
    white-space: nowrap;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .activity-strip {
    display: flex;
    min-width: 0;
    align-items: flex-start;
    gap: 0.625rem;
    padding-bottom: 0.25rem;
  }
  .activity-strip-inset {
    visibility: hidden;
    height: 0;
  }
  .activity-strip-inset :global(*) {
    animation: none;
  }
  .activity-detail {
    margin: 0.125rem 0 0 0.375rem;
    padding-left: 0.75rem;
    border-left: 0.0625rem solid
      color-mix(in oklch, var(--foreground) 9%, transparent);
  }

  .is-end .activity-detail {
    max-width: 85%;
    margin: 0.125rem 0.375rem 0 0;
    padding: 0 0.75rem 0 0;
    border-left: none;
    border-right: 0.0625rem solid
      color-mix(in oklch, var(--foreground) 9%, transparent);
  }

  :global(.activity-shimmer) {
    background: linear-gradient(
      90deg,
      var(--muted-foreground) 30%,
      var(--foreground) 50%,
      var(--muted-foreground) 70%
    );
    background-size: 12rem 100%;
    background-repeat: repeat;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: activity-shim 2.4s linear infinite;
    animation-play-state: var(--visible-animation-state, running);
  }

  :global(.activity-spinner) {
    width: var(--activity-icon-size);
    height: var(--activity-icon-size);
    border-radius: 9999px;
    border: 0.09375rem solid color-mix(in oklch, var(--foreground) 14%, transparent);
    border-top-color: var(--muted-foreground);
    animation: activity-spin 0.8s linear infinite;
    animation-play-state: var(--visible-animation-state, running);
  }

  :global(.activity-dots) {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  :global(.activity-dots > span) {
    width: 0.1875rem;
    height: 0.1875rem;
    border-radius: 9999px;
    background: color-mix(in oklch, var(--foreground) 45%, transparent);
    animation: activity-breathe 1.6s ease-in-out infinite;
    animation-play-state: var(--visible-animation-state, running);
  }
  :global(.activity-dots > span:nth-child(2)) {
    animation-delay: 0.22s;
  }
  :global(.activity-dots > span:nth-child(3)) {
    animation-delay: 0.44s;
  }

  @keyframes activity-shim {
    from {
      background-position: 0 0;
    }
    to {
      background-position: 12rem 0;
    }
  }

  @keyframes activity-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes activity-breathe {
    0%,
    100% {
      opacity: 0.3;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.activity-shimmer) {
      animation: none;
      background: none;
      -webkit-text-fill-color: var(--muted-foreground);
      color: var(--muted-foreground);
    }
    :global(.activity-spinner) {
      animation: none;
    }
    :global(.activity-dots > span) {
      animation: none;
      opacity: 0.6;
    }
  }
</style>
