<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronLeft, ChevronRight, X as CloseIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";

  let {
    label,
    detail,
    position,
    hasPrevious = false,
    hasNext = false,
    onNavigate,
    closeLabel,
    onClose,
    children,
  }: {
    label?: string;
    detail?: string;
    position?: { index: number; count: number };
    hasPrevious?: boolean;
    hasNext?: boolean;
    onNavigate?: (direction: -1 | 1) => void;
    closeLabel?: string;
    onClose?: () => void;
    children?: Snippet;
  } = $props();

  const isGallery = $derived((position?.count ?? 0) > 1);
</script>

<div class="flex shrink-0 justify-center px-3 pb-3.5">
  <div
    data-viewer-part
    class="flex min-h-12 max-w-full min-w-0 items-center gap-1 rounded-[1.75rem] border border-white/15 bg-[#262522] px-1.5 py-1 text-workspace-chrome text-white shadow-lg @max-[28rem]:gap-0 pointer-coarse:[&_button]:h-11 [&_button]:rounded-full [&_button:focus-visible]:border-white [&_button:focus-visible]:ring-white/40 [&_button:not([data-primary],[aria-disabled=true]):hover]:bg-white/10 [&_button:not([data-primary]):hover]:text-white"
  >
    {#if position && isGallery}
      <Button variant="ghost" size="icon-lg" aria-label="Previous image" title="Previous image (Left arrow)" aria-disabled={!hasPrevious} class="aria-disabled:cursor-default aria-disabled:opacity-35" onclick={() => onNavigate?.(-1)}><ChevronLeft class="size-4.5" /></Button>
      <span role="status" class="min-w-10 shrink-0 text-center text-white/70 tabular-nums">{position.index + 1} / {position.count}</span>
      <Button variant="ghost" size="icon-lg" aria-label="Next image" title="Next image (Right arrow)" aria-disabled={!hasNext} class="aria-disabled:cursor-default aria-disabled:opacity-35" onclick={() => onNavigate?.(1)}><ChevronRight class="size-4.5" /></Button>
      <span class="mx-1 h-5 w-px shrink-0 bg-white/15 @max-[28rem]:hidden"></span>
    {/if}
    {#if label}
      <!-- A gallery's name has a fixed width so the arrows stay put as you step through it. -->
      <span class="min-w-0 truncate px-2 font-medium {isGallery ? 'w-64 text-center @max-[28rem]:hidden' : 'max-w-80'}" title={label}>{label}</span>
    {/if}
    {#if detail}
      <span class="max-w-64 min-w-0 truncate pr-2 text-white/70 @max-[64rem]:hidden">{detail}</span>
    {/if}
    {#if label && children}
      <span class="mx-1 h-5 w-px shrink-0 bg-white/15"></span>
    {/if}
    {@render children?.()}
    {#if onClose}
      <Button variant="ghost" size="icon-lg" aria-label={closeLabel} title="Close (Esc)" autofocus class="ml-1 bg-white/10 pointer-coarse:w-11" onclick={onClose}><CloseIcon class="size-4.5" /></Button>
    {/if}
  </div>
</div>
