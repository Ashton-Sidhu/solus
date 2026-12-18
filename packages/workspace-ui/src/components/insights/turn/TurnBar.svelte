<script lang="ts">
  import {
    ChevronDown as NextIcon,
    ChevronLeft as BackIcon,
    ChevronUp as PreviousIcon,
    PanelRight as PanelIcon,
    Search as FindIcon,
    X as CloseIcon,
  } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../../lib/page-chrome";
  import { Button } from "../../ui/button";

  interface Props {
    listLabel: string;
    position: number;
    total: number;
    onStep: (delta: number) => void;
    onBack: () => void;
    onClose: () => void;
    onFind?: () => void;
    panelOpen: boolean;
    onTogglePanel: () => void;
    fullScreen: boolean;
    actions?: Snippet;
    menu: Snippet;
  }

  let { listLabel, position, total, onStep, onBack, onClose, onFind, panelOpen, onTogglePanel, fullScreen, actions, menu }: Props = $props();

  const canStep = $derived(position > 0 && total > 1);
</script>

<div
  class="workspace-titlebar box-content flex h-8 shrink-0 items-center gap-2 pt-5.5 text-workspace-chrome pointer-coarse:h-10 @max-[40rem]/turn:pt-3 {fullScreen
    ? 'pl-[max(0px,calc(var(--solus-chrome-lead-inset,0px)-2rem))]'
    : ''}"
>
  <button
    type="button"
    class="no-drag -ml-1.5 flex h-7 min-w-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md px-1 transition-colors hover:bg-[var(--wash-2)] pointer-coarse:h-10"
    title={fullScreen ? "Back to the list (Esc)" : "Close the turn (Esc)"}
    aria-label={fullScreen ? undefined : "Close the turn"}
    onclick={onBack}
  >
    <BackIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
    {#if fullScreen}<span class="truncate">{listLabel}</span>{/if}
  </button>
  {#if canStep}
    <span class="no-drag flex shrink-0 items-center" role="group" aria-label="Step through the list">
      <Button variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title="Previous turn" aria-label="Previous turn" onclick={() => onStep(-1)}>
        <PreviousIcon class="size-4" strokeWidth={1.5} />
      </Button>
      <Button variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title="Next turn" aria-label="Next turn" onclick={() => onStep(1)}>
        <NextIcon class="size-4" strokeWidth={1.5} />
      </Button>
      <span class="pl-1.5 whitespace-nowrap tabular-nums text-muted-foreground @max-[34rem]/turn:hidden">{position} of {total}</span>
    </span>
  {/if}
  <span class="min-w-2 flex-1" aria-hidden="true"></span>
  {#if actions}{@render actions()}{/if}
  <div class={PAGE_PILL_GROUP} role="group" aria-label="Actions">
    {#if onFind}
      <Button variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title="Find" aria-label="Find" onclick={onFind}>
        <FindIcon class="size-4" strokeWidth={1.5} />
      </Button>
    {/if}
    <Button
      variant="ghost"
      size="icon-sm"
      class={PAGE_PILL_ICON_BTN}
      title={panelOpen ? "Hide the side panel" : "Show the side panel"}
      aria-label="Side panel"
      aria-pressed={panelOpen}
      onclick={onTogglePanel}
    >
      <PanelIcon class="size-4" strokeWidth={1.5} />
    </Button>
    {@render menu()}
    <Button variant="ghost" size="icon-sm" class={PAGE_PILL_ICON_BTN} title="Close (Esc)" aria-label="Close" onclick={onClose}>
      <CloseIcon class="size-4" strokeWidth={1.5} />
    </Button>
  </div>
</div>
