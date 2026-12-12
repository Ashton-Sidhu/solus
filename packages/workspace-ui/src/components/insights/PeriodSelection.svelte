<script lang="ts">
  import {
    DRAG_THRESHOLD_PX,
    clampInstant,
    dragPeriod,
    instantAt,
    moveEdge,
    positionOf,
    type PeriodDrag,
    type PeriodEdge,
  } from "./lib/period-selection";
  import type { TimeSelection } from "./lib/volume";

  interface Props {
    domain: TimeSelection;
    period: TimeSelection | null;
    onChange: (period: TimeSelection | null) => void;
    labelOf: (at: number) => string;
    live?: boolean;
    onPreview?: (period: TimeSelection | null) => void;
    onPoint?: (x: number, y: number) => void;
    onLeave?: () => void;
    onTap?: (x: number, y: number) => void;
  }

  let { domain, period, onChange, labelOf, live = false, onPreview, onPoint, onLeave, onTap }: Props = $props();

  const KEY_STEP_SHARE = 0.01;
  const KEY_STRIDE_SHARE = 0.05;

  let surface = $state<HTMLElement | null>(null);
  let width = $state(0);
  let drag = $state.raw<PeriodDrag | null>(null);
  let preview = $state.raw<TimeSelection | null>(null);
  let pressedAt = 0;

  const shown = $derived(preview ?? period);
  const left = $derived(shown ? positionOf(shown.from, domain) * 100 : 0);
  const right = $derived(shown ? (1 - positionOf(shown.to, domain)) * 100 : 0);

  function pointIn(event: PointerEvent) {
    const bounds = surface!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function press(event: PointerEvent, next: (at: number) => PeriodDrag): void {
    if (event.button !== 0 || !surface) return;
    event.stopPropagation();
    surface.setPointerCapture(event.pointerId);
    const { x } = pointIn(event);
    pressedAt = event.clientX;
    drag = next(instantAt(x, width, domain));
  }

  function move(event: PointerEvent): void {
    const { x, y } = pointIn(event);
    if (!drag) {
      onPoint?.(x, y);
      return;
    }
    if (!preview && Math.abs(event.clientX - pressedAt) < DRAG_THRESHOLD_PX) return;
    preview = dragPeriod(drag, instantAt(x, width, domain), domain);
    onPreview?.(preview);
    if (live) onChange(preview);
  }

  function release(event: PointerEvent): void {
    const finished = drag;
    const chosen = preview;
    drag = null;
    preview = null;
    if (!finished) return;
    if (chosen) {
      onChange(chosen);
      onPreview?.(null);
      return;
    }
    const { x, y } = pointIn(event);
    if (onTap) onTap(x, y);
    else if (finished.kind === "draw") onChange(null);
  }

  function cancel(): void {
    drag = null;
    preview = null;
    onPreview?.(null);
  }

  function nudge(event: KeyboardEvent, edge: PeriodEdge): void {
    if (!period) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onChange(null);
      return;
    }
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : 0;
    if (direction === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = (domain.to - domain.from) * (event.shiftKey ? KEY_STRIDE_SHARE : KEY_STEP_SHARE);
    onChange(moveEdge(period, edge, clampInstant(period[edge] + direction * step, domain), domain));
  }

  function selectMiddle(): void {
    const quarter = (domain.to - domain.from) / 4;
    onChange({ from: domain.from + quarter, to: domain.to - quarter });
  }
</script>

{#snippet grip(edge: PeriodEdge)}
  <div
    role="slider"
    tabindex="0"
    aria-label={edge === "from" ? "Start of the period" : "End of the period"}
    aria-orientation="horizontal"
    aria-valuemin={domain.from}
    aria-valuemax={domain.to}
    aria-valuenow={shown?.[edge]}
    aria-valuetext={shown ? labelOf(shown[edge]) : undefined}
    class="group absolute top-1/2 flex h-full w-4 -translate-y-1/2 cursor-ew-resize items-center justify-center outline-none pointer-coarse:w-8 {edge === 'from'
      ? '-left-2 pointer-coarse:-left-4'
      : '-right-2 pointer-coarse:-right-4'}"
    onpointerdown={(event) => press(event, () => ({ kind: "edge", edge, start: period ?? domain }))}
    onkeydown={(event) => nudge(event, edge)}
  >
    <span
      class="flex h-7 max-h-full w-2.5 items-center justify-center rounded-[5px] bg-(--solus-tx-card-bg) shadow-[0_0_0_1px_color-mix(in_oklch,var(--foreground)_16%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_18%,transparent)] transition-transform duration-150 group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-ring motion-reduce:transition-none"
    >
      <span class="h-3 w-0.5 rounded-full bg-[color-mix(in_oklch,var(--foreground)_40%,transparent)] transition-colors group-hover:bg-foreground"></span>
    </span>
  </div>
{/snippet}

<div
  bind:this={surface}
  bind:clientWidth={width}
  role="group"
  aria-label="Period"
  class="absolute inset-0 cursor-crosshair touch-pan-y select-none"
  onpointerdown={(event) => press(event, (anchor) => ({ kind: "draw", anchor }))}
  onpointermove={move}
  onpointerup={release}
  onpointercancel={cancel}
  onpointerleave={() => !drag && onLeave?.()}
>
  {#if shown}
    <div class="pointer-events-none absolute inset-y-0 left-0 bg-background/65" style="width:{left}%"></div>
    <div class="pointer-events-none absolute inset-y-0 right-0 bg-background/65" style="width:{right}%"></div>
    <div class="absolute inset-y-0" style="left:{left}%;right:{right}%">
      <div
        role="presentation"
        class="absolute inset-0 rounded-lg border border-[color-mix(in_oklch,var(--foreground)_16%,transparent)] shadow-[shadow:0_1px_2px_color-mix(in_oklch,var(--foreground)_4%,transparent),0_6px_16px_-8px_color-mix(in_oklch,var(--foreground)_14%,transparent)] {drag?.kind === 'move'
          ? 'cursor-grabbing'
          : 'cursor-grab'}"
        onpointerdown={(event) => press(event, (grabbedAt) => ({ kind: "move", grabbedAt, start: period ?? domain }))}
      ></div>
      {@render grip("from")}
      {@render grip("to")}
    </div>
  {:else}
    <button
      type="button"
      class="sr-only rounded-full bg-(--solus-tx-card-bg) text-insights-chrome focus-visible:not-sr-only focus-visible:absolute focus-visible:top-1 focus-visible:left-1 focus-visible:px-3 focus-visible:py-1 focus-visible:ring-2 focus-visible:ring-ring"
      onpointerdown={(event) => event.stopPropagation()}
      onclick={selectMiddle}
    >
      Select a period
    </button>
  {/if}
</div>
