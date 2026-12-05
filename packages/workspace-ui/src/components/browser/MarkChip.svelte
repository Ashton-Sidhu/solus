<script lang="ts">
  import {
    MousePointerClick,
    PenLine,
    Square,
    X as XIcon,
  } from "@lucide/svelte";
  import type { BrowserMarkChip } from "../../lib/browser-annotation";
  import type { Component } from "svelte";

  interface Props {
    chip: BrowserMarkChip;
    sent?: boolean;
    onRemove?: () => void;
    onOpen?: () => void;
  }

  let { chip, sent = false, onRemove, onOpen }: Props = $props();

  const TOOL_ICONS = {
    pick: MousePointerClick,
    region: Square,
    draw: PenLine,
  } satisfies Record<BrowserMarkChip["tool"], Component>;
  const ToolIcon = $derived(TOOL_ICONS[chip.tool]);
</script>

{#snippet shell()}
  <span class="flex shrink-0 items-center text-(--solus-text-tertiary) opacity-55" aria-hidden="true">
    <ToolIcon size={11} strokeWidth={1.5} />
  </span>
  <span
    class="flex size-4 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-semibold tracking-tight tabular-nums {chip.resolved
      ? 'bg-primary text-[color:var(--primary-foreground)]'
      : 'text-(--solus-text-tertiary) shadow-[inset_0_0_0_1.5px_var(--idle)]'}"
  >
    {chip.pin}
  </span>
  <span
    class="max-w-[12.5rem] shrink-0 truncate {chip.isQuote ? '' : 'font-mono'} {chip.resolved
      ? ''
      : 'text-(--solus-text-tertiary) line-through decoration-[var(--idle)]'}"
  >
    {chip.label}
  </span>
  {#if chip.host}
    <span class="flex min-w-0 items-center text-(--solus-text-tertiary) opacity-60">
      <span class="shrink-0">{chip.host}</span>
      {#if chip.path}
        <span class="truncate">{chip.path}</span>
      {/if}
      {#if chip.theme}
        <span class="shrink-0 whitespace-pre"> · {chip.theme}</span>
      {/if}
    </span>
  {/if}
  {#if onRemove}
    <button
      type="button"
      onclick={onRemove}
      aria-label="Remove mark {chip.pin}"
      class="flex size-5 shrink-0 items-center justify-center rounded-md text-(--solus-text-tertiary) opacity-55 transition-[background-color,color,opacity] duration-[var(--duration-quick)] hover:bg-[var(--wash-2)] hover:text-(--solus-text-primary) hover:opacity-100 focus-visible:bg-[var(--wash-2)] focus-visible:text-(--solus-text-primary) focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-1"
    >
      <XIcon size={10} strokeWidth={1.5} />
    </button>
  {/if}
{/snippet}

{#if sent && onOpen}
  <button
    type="button"
    onclick={onOpen}
    title={chip.title}
    data-testid="mark-chip"
    class="text-chrome-shelf inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-md border border-[color-mix(in_oklch,var(--foreground)_11%,transparent)] bg-card pr-1.5 pl-[0.1875rem] transition-colors hover:border-[color-mix(in_oklch,var(--primary)_55%,transparent)] focus-visible:border-[color-mix(in_oklch,var(--primary)_55%,transparent)] focus-visible:outline-none"
  >
    {@render shell()}
  </button>
{:else}
  <span
    title={chip.title}
    data-testid="mark-chip"
    class="text-chrome-shelf inline-flex max-w-full shrink-0 items-center gap-1.5 bg-card {sent
      ? 'h-6 rounded-md border border-[color-mix(in_oklch,var(--foreground)_11%,transparent)] pr-1.5 pl-[0.1875rem]'
      : 'h-6.5 rounded-lg pr-[0.1875rem] pl-1 shadow-[shadow:inset_0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent)] transition-shadow hover:shadow-[shadow:inset_0_0_0_0.5px_color-mix(in_oklch,var(--primary)_45%,transparent)]'}"
  >
    {@render shell()}
  </span>
{/if}
