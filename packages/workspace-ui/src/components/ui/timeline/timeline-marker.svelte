<script lang="ts">
  /** The marker of one timeline step, shared by the vertical and the row layouts so the two never draw a state differently. */
  import { LoaderCircle as SpinnerIcon } from "@lucide/svelte";
  import type { TimelineStepState } from "./timeline";

  interface Props {
    entry: TimelineStepState;
    compact: boolean;
    /** The marker's own name for assistive technology; absent when the step's title says it. */
    label?: string;
    /** Hidden from assistive technology, as the setup layout's markers are. */
    hidden: boolean;
  }

  let { entry, compact, label, hidden }: Props = $props();
  const isOpen = $derived(entry.status === "open");
</script>

<span
  class={[
    "flex shrink-0 items-center justify-center rounded-full",
    compact ? "size-5" : "size-5.5",
    entry.marker === "spinner" && "text-(--solus-text-tertiary)",
    entry.marker === "failed" && "bg-(--solus-status-error-bg) text-(--solus-status-error)",
    entry.marker === "warning" && "bg-[color:color-mix(in_oklch,var(--warning)_16%,transparent)] text-(--warning)",
    entry.marker === "check" && "bg-(--solus-status-live-bg) text-(--solus-status-live)",
    (entry.marker === "number" || entry.marker === "skipped") && "text-[11px] leading-3.5 font-semibold",
    entry.marker === "number" && isOpen && "bg-(--solus-text-primary) text-background",
    entry.marker === "number" && !isOpen && "border-[1.5px] border-border text-(--solus-text-tertiary)",
    entry.marker === "skipped" && "border-[1.5px] border-dashed border-border text-(--solus-text-tertiary)",
  ]}
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={hidden ? true : undefined}
>
  {#if entry.marker === "spinner"}
    <SpinnerIcon size={compact ? 20 : 22} strokeWidth={1.5} class="animate-spin motion-reduce:animate-none" />
  {:else if entry.marker === "failed" || entry.marker === "warning"}
    <svg width="11" height="11" viewBox="0 0 24 24">
      <path d="M12 5v9M12 19.5v.01" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" />
    </svg>
  {:else if entry.marker === "check"}
    <svg width="11" height="11" viewBox="0 0 24 24">
      <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  {:else if entry.marker === "skipped"}–{:else}{entry.number}{/if}
</span>
