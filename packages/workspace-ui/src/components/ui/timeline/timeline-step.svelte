<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TimelineStepCopy, TimelineStepState } from "./timeline";
  import TimelineMarker from "./timeline-marker.svelte";

  interface StepProps {
    /** `row`: the steps run left to right in an `<ol class="flex">`, each joined to the next by its connector. */
    layout?: "setup" | "compact" | "row";
    /** `row` only: how far the connector after this step is filled, 0–100, while the step reports a percentage. */
    progress?: number;
    entry: TimelineStepState;
    copy: TimelineStepCopy;
    isFirst?: boolean;
    isLast: boolean;
    onedit?: () => void;
    trailing?: Snippet;
    body?: Snippet;
    /** Shown under a folded step's line while its work goes on, such as a cloud host that starts. */
    foldedBody?: Snippet;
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
    foldedBody?: never;
    progress?: never;
  }

  let {
    layout = "setup", entry, copy, isFirst, isLast, onedit, trailing, body, foldedBody, progress,
    glyph, tone, ariaHidden, style, children, class: className,
  }: StepProps | ActivityProps = $props();

  // A row step has the compact marker, title and detail; only its direction differs.
  const compact = $derived(layout === "compact" || layout === "row");
  const isOpen = $derived(entry?.status === "open");
  const isDone = $derived(entry?.status === "done");
  const hasEdit = $derived(isDone && onedit && copy?.editLabel);
  const markerLabels = { check: "Done", failed: "Failed", warning: "Warning", skipped: "Skipped", spinner: "In progress" };
  const markerLabel = $derived(compact && entry && entry.marker !== "number" ? markerLabels[entry.marker] : undefined);
</script>

<li
  class={[
    "flex",
    layout === "row" && ["min-w-0 items-start", !isLast && "flex-1"],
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
  {:else if entry && copy && layout === "row"}
    <TimelineMarker {entry} compact label={markerLabel} hidden={false} />
    <div class="flex min-w-0 shrink-0 flex-col">
      <span
        class={[
          "leading-5",
          isOpen || entry.marker === "failed" || entry.marker === "warning"
            ? "font-semibold text-(--solus-text-primary)"
            : isDone ? "font-medium text-(--solus-text-secondary)" : "font-medium text-(--solus-text-tertiary)",
        ]}
      >{copy.title}</span>
      {#if copy.detail}
        <span class={["max-w-64 truncate text-xs leading-4", entry.marker === "failed" ? "text-(--solus-status-error)" : "text-(--solus-text-tertiary)"]}>{copy.detail}</span>
      {/if}
    </div>
    {#if !isLast}
      <!-- The connector to the next step. While this step reports a percentage it fills in ink, as the setup card's bar does. -->
      <span class="relative mt-2.5 h-px min-w-6 flex-1 bg-(--hairline)" aria-hidden="true">
        {#if progress !== undefined}
          <span class="absolute inset-y-[-0.5px] left-0 bg-(--solus-text-primary) transition-[width] duration-200 ease-out motion-reduce:transition-none" style:width="{Math.min(100, Math.max(0, progress))}%"></span>
        {/if}
      </span>
    {/if}
    {#if trailing}{@render trailing()}{/if}
  {:else if entry && copy}
    <div class={["flex shrink-0 flex-col items-center gap-1.5", compact ? "w-5" : "w-5.5", compact && !isLast && "pb-1.5"]}>
      <TimelineMarker {entry} {compact} label={markerLabel} hidden={!compact} />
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
      {:else if foldedBody && isDone && !compact}
        <div class="col-span-full min-w-0 pt-3">
          {@render foldedBody()}
        </div>
      {/if}
    </div>
  {/if}
</li>
