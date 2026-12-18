<script lang="ts" module>
  import type { Component, Snippet } from "svelte";

  export const PANEL_ROW_ICON_SIZE = 16;

  export type ActionRowPhase = "idle" | "loading" | "success" | "error";
  export type ActionRowIcon = Component<{ size?: number }>;

  export interface ActionRowItem {
    key: string;
    label: string;
    icon: ActionRowIcon;
    phase: ActionRowPhase;
    danger?: boolean;
    disabled?: boolean;
    badge?: string;
    badgePrefix?: string;
    badgeIcon?: ActionRowIcon;
    diffStat?: { insertions: number; deletions: number };
    iconTone?: "success" | "running" | "danger" | "review";
    badgeIconTone?: "success" | "running" | "danger";
    hint?: string;
    tooltip?: string;
  }
</script>

<script lang="ts">
  import { Check as CheckIcon, LoaderCircle as SpinnerGapIcon } from "@lucide/svelte";
  import Kbd from "@solus/workspace-ui/components/ui/Kbd.svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { formatLineCount } from "./lib/changes-row";

  interface Props {
    item: ActionRowItem;
    ariaLabel?: string;
    split?: boolean;
    current?: boolean;
    iconSnippet?: Snippet;
    onInspect?: () => void;
    onActivate: (
      event: MouseEvent & { currentTarget: HTMLButtonElement },
    ) => void;
  }
  let { item, ariaLabel, split = false, current, iconSnippet, onInspect, onActivate }: Props = $props();
  const hasTrailing = $derived(!!(item.diffStat?.insertions || item.diffStat?.deletions || item.badgeIcon || item.badge || item.hint));
</script>

<TooltipUI.Root>
  <TooltipUI.Trigger>
    {#snippet child({ props: tooltipProps })}
      <button
        {...tooltipProps}
        type="button"
        class="menu-row"
        data-panel-action={item.key}
        class:split-primary={split}
        class:is-danger={item.danger}
        class:is-success={item.phase === "success"}
        class:is-loading={item.phase === "loading"}
        class:has-badge-prefix={!!item.badge && !!item.badgePrefix}
        aria-label={ariaLabel}
        aria-current={current ? "true" : undefined}
        disabled={item.disabled}
        onclick={onActivate}
        onmouseenter={() => { if (!item.disabled) onInspect?.(); }}
        onfocusin={() => { if (!item.disabled) onInspect?.(); }}
      >
        <span class="menu-left">
          <span class="menu-icon" data-tone={item.iconTone}>
            {#if item.phase === "loading"}
              <span class="glyph-spin"><SpinnerGapIcon size={PANEL_ROW_ICON_SIZE} /></span>
            {:else if item.phase === "success"}
              <span class="glyph-pop"><CheckIcon size={PANEL_ROW_ICON_SIZE} weight="bold" /></span>
            {:else if iconSnippet}
              {@render iconSnippet()}
            {:else}
              {@const Icon = item.icon}
              <Icon size={PANEL_ROW_ICON_SIZE} />
            {/if}
          </span>
          <span class="menu-label">{item.label}</span>
        </span>
        {#if hasTrailing}
          <span class="menu-right">
            {#if item.diffStat?.insertions}<span class="menu-trail stat-add"
                >+{formatLineCount(item.diffStat.insertions)}</span
              >{/if}
            {#if item.diffStat?.deletions}<span class="menu-trail stat-del"
                >−{formatLineCount(item.diffStat.deletions)}</span
              >{/if}
            {#if item.badgeIcon}{@const BadgeIcon = item.badgeIcon}<span
                class="menu-trail inline-flex"
                data-tone={item.badgeIconTone}><BadgeIcon size={14} /></span
              >{/if}
            {#if item.badge && item.badgePrefix}<span class="menu-trail badge-with-prefix"
                ><span class="badge-prefix">{item.badgePrefix}</span><span
                  >{item.badge}</span
                ></span
              >{:else if item.badge}<span class="menu-trail">{item.badge}</span>{/if}
            {#if item.hint}<Kbd variant="inline"
                >{item.hint}</Kbd
              >{/if}
          </span>
        {/if}
      </button>
    {/snippet}
  </TooltipUI.Trigger>
  <TooltipUI.Content value={item.tooltip ?? null} />
</TooltipUI.Root>

<style>
  .menu-row {
    width: 100%;
    min-height: 2rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3125rem 0.5rem;
    border: none;
    border-radius: 0.4375rem;
    background: transparent;
    color: var(--solus-text-secondary);
    font-size: inherit;
    font-weight: 400;
    text-align: left;
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }
  .menu-row.split-primary {
    flex: 1;
    min-width: 0;
  }
  .menu-row:hover,
  .menu-row[aria-current="true"] {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .menu-row:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }
  .menu-row:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .menu-row.is-loading {
    opacity: 0.85;
  }
  .menu-left {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .menu-icon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--solus-text-secondary);
    transition: color 0.15s ease;
  }
  .menu-row:hover .menu-icon,
  .menu-row[aria-current="true"] .menu-icon {
    color: var(--solus-text-primary);
  }
  .menu-icon[data-tone="success"],
  .menu-row:hover .menu-icon[data-tone="success"] {
    color: var(--solus-status-complete);
  }
  .menu-icon[data-tone="running"],
  .menu-row:hover .menu-icon[data-tone="running"] {
    color: var(--solus-status-running);
  }
  .menu-icon[data-tone="danger"],
  .menu-row:hover .menu-icon[data-tone="danger"] {
    color: var(--solus-status-error);
  }
  .menu-icon[data-tone="review"],
  .menu-row:hover .menu-icon[data-tone="review"] {
    color: var(--review);
  }
  .menu-trail[data-tone="success"] {
    color: var(--solus-status-complete);
  }
  .menu-trail[data-tone="running"] {
    color: var(--solus-status-running);
  }
  .menu-trail[data-tone="danger"] {
    color: var(--solus-status-error);
  }
  .menu-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .menu-right {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    flex-shrink: 0;
    min-width: 0;
  }
  .menu-trail {
    flex-shrink: 0;
    max-width: 10rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--solus-text-tertiary);
    font-size: var(--text-chrome-dense);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .menu-row.has-badge-prefix .menu-right {
    flex-shrink: 1000;
    min-width: auto;
  }
  .menu-trail.badge-with-prefix {
    flex-shrink: 1;
    min-width: 0;
    display: inline-grid;
    grid-template-columns: minmax(0, max-content) max-content;
  }
  .badge-prefix {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .menu-trail.stat-add {
    color: var(--solus-diff-added-text-vivid);
  }
  .menu-trail.stat-del {
    color: var(--solus-diff-removed-text-vivid);
  }
  .menu-row.is-danger,
  .menu-row.is-danger .menu-icon {
    color: var(--solus-status-error);
  }
  .menu-row.is-danger:hover {
    color: var(--solus-status-error);
    background: var(--solus-status-error-bg);
  }
  .menu-row.is-danger:hover .menu-icon {
    color: var(--solus-status-error);
  }

  .menu-row.is-success,
  .menu-row.is-success .menu-icon {
    color: var(--solus-status-complete);
  }

  .glyph-spin,
  .glyph-pop {
    display: inline-flex;
  }
  @media (prefers-reduced-motion: no-preference) {
    .glyph-spin {
      animation: glyph-spin 0.7s linear infinite;
    }
    .glyph-pop {
      animation: glyph-pop 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }
  }
  @keyframes glyph-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes glyph-pop {
    0% {
      transform: scale(0.5);
      opacity: 0;
    }
    60% {
      transform: scale(1.15);
    }
    100% {
      transform: scale(1);
      opacity: 1;
    }
  }
</style>
