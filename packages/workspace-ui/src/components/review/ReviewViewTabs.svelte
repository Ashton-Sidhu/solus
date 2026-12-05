<script lang="ts">
  import { RefreshCw as ArrowsClockwiseIcon, TriangleAlert as TriangleAlertIcon } from "@lucide/svelte";
  import type { ReviewView } from "../../contexts/workspace/routing/route-registry";
  import type { LensTabState } from "./lib/lens-surface";
  import { PAGE_PILL_GROUP } from "../../lib/page-chrome";

  let {
    view,
    guideState,
    showGuide = true,
    showLens = true,
    lensState = "absent",
    onSelect,
  }: {
    view: ReviewView;
    showGuide?: boolean;
    showLens?: boolean;
    guideState: "absent" | "generating" | "unread" | "ready";
    lensState?: LensTabState;
    onSelect: (view: ReviewView) => void;
  } = $props();

  const TABS: { id: ReviewView; label: string }[] = [
    { id: "map", label: "Map" },
    { id: "guide", label: "Guide" },
    { id: "lens", label: "Lens" },
    { id: "diff", label: "Diff" },
  ];

  const tabs = $derived(
    TABS.filter((tab) => (tab.id !== "guide" || showGuide) && (tab.id !== "lens" || showLens)),
  );

  const guideHint = $derived(
    guideState === "absent"
      ? "No guide yet — generate one"
      : guideState === "generating"
        ? "Generating the review guide…"
        : guideState === "unread"
          ? "A new guide is ready"
          : undefined,
  );

  const lensHint = $derived(
    lensState === "generating"
      ? "Making the lens…"
      : lensState === "unread"
        ? "A new lens is ready"
        : lensState === "attention"
          ? "The last lens run failed"
          : undefined,
  );
</script>

<div
  class="{PAGE_PILL_GROUP} self-center"
  role="tablist"
  aria-label="Review views"
>
  {#each tabs as tab (tab.id)}
    {@const isActive = view === tab.id}
    {@const isUnread =
      (tab.id === "guide" && guideState === "unread") || (tab.id === "lens" && lensState === "unread")}
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      title={tab.id === "guide" ? guideHint : tab.id === "lens" ? lensHint : undefined}
      class="relative flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-workspace-chrome transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area {isActive
        ? 'bg-[var(--wash-2)] font-medium text-foreground'
        : isUnread
          ? 'bg-transparent font-medium text-(--success) hover:bg-[var(--wash-1)]'
          : 'bg-transparent font-normal text-muted-foreground hover:bg-[var(--wash-1)] hover:text-foreground'}"
      onclick={() => onSelect(tab.id)}
    >
      {tab.label}
      {#if tab.id === "guide"}
        {#if guideState === "generating"}
          <ArrowsClockwiseIcon
            size={11}
            class="shrink-0 animate-spin [animation-duration:1.2s] motion-reduce:animate-none"
          />
        {/if}
      {:else if tab.id === "lens"}
        {#if lensState === "generating"}
          <ArrowsClockwiseIcon
            size={11}
            class="shrink-0 animate-spin [animation-duration:1.2s] motion-reduce:animate-none"
          />
        {:else if lensState === "attention"}
          <TriangleAlertIcon size={11} class="shrink-0" aria-hidden="true" />
        {/if}
      {/if}
    </button>
  {/each}
</div>
