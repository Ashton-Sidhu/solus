<script lang="ts">
  import {
    ArrowUp as ArrowUpIcon,
    ChevronLeft as CaretLeftIcon,
    ChevronRight as CaretRightIcon,
  } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { formatComboText } from "../../lib/keybindings/match";
  import type { PathCrumb } from "./lib/browse-path";

  interface Props {
    crumbs: PathCrumb[];
    canGoBack: boolean;
    canGoForward: boolean;
    canGoUp: boolean;
    onBack: () => void;
    onForward: () => void;
    onUp: () => void;
    onNavigate: (path: string) => void;
  }

  let { crumbs, canGoBack, canGoForward, canGoUp, onBack, onForward, onUp, onNavigate }: Props = $props();

  let trailEl: HTMLElement | null = $state(null);

  $effect(() => {
    void crumbs;
    if (trailEl) trailEl.scrollLeft = trailEl.scrollWidth;
  });
</script>

<div class="flex shrink-0 items-center gap-0.5">
  <Button
    variant="ghost"
    size="icon-sm"
    tabindex={-1}
    class="text-muted-foreground"
    disabled={!canGoBack}
    onmousedown={(e) => e.preventDefault()}
    onclick={onBack}
    title={`Back (${formatComboText({ mod: true, code: "BracketLeft" })})`}
    aria-label="Back"
  >
    <CaretLeftIcon size={16} />
  </Button>
  <Button
    variant="ghost"
    size="icon-sm"
    tabindex={-1}
    class="text-muted-foreground"
    disabled={!canGoForward}
    onmousedown={(e) => e.preventDefault()}
    onclick={onForward}
    title={`Forward (${formatComboText({ mod: true, code: "BracketRight" })})`}
    aria-label="Forward"
  >
    <CaretRightIcon size={16} />
  </Button>
  <Button
    variant="ghost"
    size="icon-sm"
    tabindex={-1}
    class="text-muted-foreground"
    disabled={!canGoUp}
    onmousedown={(e) => e.preventDefault()}
    onclick={onUp}
    title="Up one folder (←)"
    aria-label="Up one folder"
  >
    <ArrowUpIcon size={16} />
  </Button>
</div>

<nav
  bind:this={trailEl}
  class="crumb-strip flex h-7 min-w-0 flex-1 items-center overflow-x-auto"
  aria-label="Path breadcrumbs"
>
  {#each crumbs as crumb, i (crumb.path)}
    {#if i > 0 && crumbs[i - 1].label !== "/"}
      <span class="shrink-0 text-workspace-chrome text-muted-foreground opacity-40" aria-hidden="true">/</span>
    {/if}
    <button
      type="button"
      tabindex={-1}
      class="min-h-6 shrink-0 whitespace-nowrap rounded-md px-1.5 text-workspace-chrome outline-none
        hover:bg-[var(--wash-2)]
        {i === crumbs.length - 1 ? 'font-medium' : 'text-muted-foreground'}"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => onNavigate(crumb.path)}
      title={crumb.path}
    >
      {crumb.label}
    </button>
  {/each}
</nav>

<style>
  .crumb-strip {
    scrollbar-width: none;
    touch-action: pan-x;
  }
  .crumb-strip::-webkit-scrollbar {
    display: none;
  }
</style>
