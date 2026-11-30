<script lang="ts">
  import type { Snippet } from "svelte";
  import { LoaderCircle as SpinnerIcon } from "@lucide/svelte";
  import type { TimelineStepCopy, TimelineStepState } from "./timeline";

  interface StepProps {
    layout?: "setup" | "compact";
    entry: TimelineStepState;
    copy: TimelineStepCopy;
    isFirst?: boolean;
    isLast: boolean;
    onedit?: () => void;
    trailing?: Snippet;
    body?: Snippet;
    children?: never;
    style?: string;
    class?: string;
    glyph?: never;
    tone?: never;
    ariaHidden?: never;
  }

  interface ActivityProps {
    layout: "activity";
    children: Snippet;
    glyph?: Snippet;
    tone?: "accent" | "positive" | "avatar";
    class?: string;
    ariaHidden?: boolean;
    entry?: never;
    copy?: never;
    isFirst?: never;
    isLast?: never;
    onedit?: never;
    trailing?: never;
    style?: never;
    body?: never;
  }

  let {
    layout = "setup", entry, copy, isFirst, isLast, onedit, trailing, body,
    glyph, tone, ariaHidden, style, children, class: className,
  }: StepProps | ActivityProps = $props();

  const compact = $derived(layout === "compact");
  const isOpen = $derived(entry?.status === "open");
  const isDone = $derived(entry?.status === "done");
  const hasEdit = $derived(isDone && onedit && copy?.editLabel);
  const markerLabels = { check: "Done", failed: "Failed", warning: "Warning", skipped: "Skipped", spinner: "In progress" };
  const markerLabel = $derived(compact && entry && entry.marker !== "number" ? markerLabels[entry.marker] : undefined);
</script>

<li
  class={[
    "flex",
    layout === "activity" ? "relative gap-2" : compact ? "gap-2.5" : "gap-4.5",
    layout === "setup" && isFirst && "pt-7",
    className,
  ]}
  {style}
  aria-current={isOpen ? "step" : undefined}
  aria-hidden={ariaHidden}
>
  {#if layout === "activity"}
    <!-- Activity feeds draw one line behind their rows, including the spaces between rows. -->
    <span
      class={[
        "relative grid size-[22px] shrink-0 place-items-center",
        glyph && "z-10 mt-0.5 rounded-full",
        glyph && (tone === "avatar" ? "bg-background" : "bg-[color-mix(in_oklch,var(--foreground)_6%,var(--background))]"),
        tone === "accent" ? "text-primary" : tone === "positive" ? "text-(--solus-art-positive)" : "text-muted-foreground",
      ]}
      aria-hidden="true"
    >
      {@render glyph?.()}
    </span>
    {@render children?.()}
  {:else if entry && copy}
    <div class={["flex shrink-0 flex-col items-center gap-1.5", compact ? "w-5" : "w-5.5", compact && !isLast && "pb-1.5"]}>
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
        role={markerLabel ? "img" : undefined}
        aria-label={markerLabel}
        aria-hidden={compact ? undefined : true}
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
      {#if !isLast}<span class="w-px flex-1 bg-(--hairline)" aria-hidden="true"></span>{/if}
    </div>

    <div
      class={[
        "grid min-w-0 flex-1 items-start",
        trailing || hasEdit ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
        compact ? "gap-x-3" : "gap-x-3.5",
        compact ? !isLast && "pb-4" : isLast ? "pb-7" : isOpen ? "pb-6.5" : "pb-5.5",
      ]}
    >
      <svelte:element
        this={compact ? "span" : "h2"}
        class={[
          "m-0",
          compact ? "leading-5" : "text-[15px] leading-5.5",
          isOpen || (compact && (entry.marker === "failed" || entry.marker === "warning"))
            ? "font-semibold text-(--solus-text-primary)"
            : isDone ? "font-medium text-(--solus-text-secondary)" : "font-medium text-(--solus-text-tertiary)",
        ]}
      >{copy.title}</svelte:element>
      {#if trailing}
        {@render trailing()}
      {:else if hasEdit}
        <button
          type="button"
          class="shrink-0 rounded-sm text-[13px] leading-5.5 font-medium text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-ring"
          aria-label="{copy.editLabel} {copy.title}"
          onclick={onedit}
        >
          {copy.editLabel}
        </button>
      {/if}
      {#if copy.detail}
        <p
          class={[
            "m-0 mt-0.5",
            compact ? "col-span-full text-xs leading-normal" : "col-start-1 text-[13px] leading-4.5",
            !compact && entry.marker === "failed"
              ? "text-(--solus-status-error)"
              : [isDone && (!compact || entry.marker === "check") ? "truncate" : "text-pretty", "text-(--solus-text-tertiary)"],
          ]}
        >{copy.detail}</p>
      {/if}
      {#if body && (compact || isOpen)}
        <div class="col-span-full min-w-0" class:pt-2.5={!compact}>
          {@render body()}
        </div>
      {/if}
    </div>
  {/if}
</li>
