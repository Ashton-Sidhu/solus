<script lang="ts" generics="Id extends string">
  import { tick, type Component } from "svelte";
  import SidebarRowLayoutChip from "./SidebarRowLayoutChip.svelte";
  import { SidebarRowLayoutDrag } from "./lib/sidebar-row-layout-drag.svelte";
  import {
    dropSidebarRowChoice,
    laneOfSidebarRowChoice,
    moveSidebarRowChoice,
    stepSidebarRowChoice,
    type SidebarRowChoiceLane,
    type SidebarRowChoices,
  } from "./lib/sidebar-row-hover";

  /**
   * The hover actions or the tooltip lines of the Session rows dialog: a lane
   * of the items that show, in order, and one of the hidden items. A chip moves
   * by drag, or by the arrow keys while it has focus; a click (or Enter) moves
   * it to the other lane, and Delete hides it. Every change saves at once.
   */
  // Inline, not an interface: a generic component cannot export a private name.
  let { id: sectionId, title, hint, choices, labelOf, iconOf, onChange, note }: {
    /** The section's id, for its heading and lanes. */
    id: string;
    title: string;
    hint: string;
    choices: SidebarRowChoices<Id>;
    labelOf: (id: Id) => string;
    iconOf: (id: Id) => Component<{ size?: number; class?: string }>;
    onChange: (next: SidebarRowChoices<Id>) => void;
    /** Under the lanes: what the choice does not change. */
    note?: string;
  } = $props();

  const LANES = ["shown", "hidden"] as const satisfies readonly SidebarRowChoiceLane[];
  // The drag names a lane as the layout editor does: a line's index, or hidden.
  const dragLane = (lane: SidebarRowChoiceLane) => (lane === "shown" ? 0 : "hidden");
  const laneLabel = (lane: SidebarRowChoiceLane) => (lane === "shown" ? "Shown" : "Hidden");

  let lanesEl = $state<HTMLElement | null>(null);
  let announcement = $state("");
  let suppressClick = false;
  const drag = new SidebarRowLayoutDrag(
    () => lanesEl,
    (key, lane, insertion) => {
      const item = itemOf(key);
      if (item) void commit(dropSidebarRowChoice(choices, item, lane === "hidden" ? "hidden" : "shown", insertion), item);
    },
  );

  const itemOf = (key: string): Id | undefined => [...choices.shown, ...choices.hidden].find((candidate) => candidate === key);
  const itemsOf = (lane: SidebarRowChoiceLane) => (lane === "shown" ? choices.shown : choices.hidden);

  async function commit(next: SidebarRowChoices<Id>, item: Id) {
    if (next === choices) return;
    onChange(next);
    const lane = laneOfSidebarRowChoice(next, item);
    announcement = lane ? `${labelOf(item)} moved to ${laneLabel(lane).toLowerCase()}` : "";
    // The chip may now render in the other lane: give it its focus back.
    await tick();
    lanesEl?.querySelector<HTMLElement>(`[data-row-chip="${item}"] [data-row-chip-handle]`)?.focus();
  }

  function toggle(item: Id) {
    const lane = laneOfSidebarRowChoice(choices, item);
    void commit(moveSidebarRowChoice(choices, item, lane === "shown" ? "hidden" : "shown", Number.POSITIVE_INFINITY), item);
  }

  function onChipKeydown(event: KeyboardEvent, item: Id) {
    if (event.key === "Escape" && drag.cancel()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const direction =
      event.key === "ArrowLeft" ? "left" : event.key === "ArrowRight" ? "right" : event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : null;
    if (direction) {
      event.preventDefault();
      const next = stepSidebarRowChoice(choices, item, direction);
      if (next) void commit(next, item);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && laneOfSidebarRowChoice(choices, item) === "shown") {
      event.preventDefault();
      void commit(moveSidebarRowChoice(choices, item, "hidden", Number.POSITIVE_INFINITY), item);
    }
  }
</script>

<svelte:window
  onkeydowncapture={(event) => {
    // Escape mid-drag drops nothing and leaves the dialog open.
    if (event.key === "Escape" && drag.cancel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}
/>

<section class="flex flex-col gap-3" aria-labelledby="{sectionId}-title">
  <div class="flex items-baseline gap-2">
    <h3 id="{sectionId}-title" class="text-workspace-chrome font-semibold text-foreground">{title}</h3>
    <span class="text-[13px] leading-[1.125rem] text-(--solus-text-tertiary)">{hint}</span>
  </div>
  <div bind:this={lanesEl} class="flex flex-col gap-2">
    {#each LANES as lane (lane)}
      {@const items = itemsOf(lane)}
      {@const isTarget = drag.target?.lane === dragLane(lane)}
      <div
        class="flex items-start gap-3 rounded-xl border p-2 transition-colors duration-100 @max-[30rem]:flex-col @max-[30rem]:gap-1.5 {isTarget
          ? 'border-primary bg-[color-mix(in_oklch,var(--primary)_6%,transparent)]'
          : lane === 'hidden'
            ? 'border-dashed border-[color-mix(in_oklch,var(--foreground)_20%,transparent)]'
            : 'border-border bg-[color-mix(in_oklch,var(--foreground)_2%,transparent)]'}"
      >
        <span
          id="{sectionId}-lane-{lane}"
          class="w-14 shrink-0 pt-[0.4375rem] pl-1.5 text-[13px] leading-[1.125rem] font-medium text-(--solus-text-tertiary) pointer-coarse:pt-2.5"
        >
          {laneLabel(lane)}
        </span>
        <div
          data-row-lane={dragLane(lane)}
          role="list"
          aria-labelledby="{sectionId}-lane-{lane}"
          class="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1.5 pointer-coarse:min-h-10"
        >
          {#each items as item, index (item)}
            <SidebarRowLayoutChip
              token={{ id: item, key: item, form: null }}
              label={labelOf(item)}
              ariaLabel="{labelOf(item)}, {laneLabel(lane).toLowerCase()}, {index + 1} of {items.length}"
              icon={iconOf(item)}
              forms={[]}
              isHidden={lane === "hidden"}
              isDragged={drag.draggedKey === item}
              marksBefore={isTarget && drag.target?.insertion === index}
              marksAfter={isTarget && index === items.length - 1 && drag.target?.insertion === items.length}
              onForm={() => {}}
              onpointerdown={(event) => drag.down(event, item)}
              onpointermove={(event) => drag.move(event)}
              onpointerup={(event) => {
                suppressClick = drag.up(event);
              }}
              onpointercancel={() => drag.cancel()}
              onclick={(event) => {
                if (suppressClick) event.preventDefault();
                else toggle(item);
                suppressClick = false;
              }}
              onkeydown={(event) => onChipKeydown(event, item)}
            />
          {:else}
            <span class="px-1.5 text-[13px] leading-[1.125rem] {isTarget ? 'text-primary' : 'text-(--solus-text-tertiary)'}">
              {lane === "hidden" ? "Nothing hidden" : "Nothing shows"}
            </span>
          {/each}
        </div>
      </div>
    {/each}
  </div>
  {#if note}
    <p class="text-[13px] leading-[1.1875rem] text-(--solus-text-tertiary)">{note}</p>
  {/if}
  <p class="sr-only" aria-live="polite">{announcement}</p>
</section>
