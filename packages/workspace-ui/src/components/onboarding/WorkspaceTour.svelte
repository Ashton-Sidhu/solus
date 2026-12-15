<script lang="ts">
  import { onMount, tick } from "svelte";
  import { ArrowRight, Check, X } from "@lucide/svelte";
  import { tourLayout, type TourRect } from "@solus/client-core/tour-layout";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { availableTourSteps, followTourTarget } from "./lib/workspace-tour";

  let { onfinish }: { onfinish: () => void } = $props();
  const steps = availableTourSteps();
  let index = $state(0);
  const step = $derived(steps[index]);
  const last = $derived(index === steps.length - 1);
  let dialog: HTMLDialogElement;
  let primary: HTMLButtonElement | null = $state(null);
  let width = $state(0);
  let height = $state(0);
  let cardWidth = $state(0);
  let cardHeight = $state(0);
  let waitingForHost = $state(false);
  let target = $state.raw<TourRect | null>(null);
  const layout = $derived(tourLayout(
    { left: 12, top: 12, width: width - 24, height: height - 24 },
    target, { width: cardWidth, height: cardHeight },
  ));

  onMount(() => {
    dialog.showModal();
    primary?.focus();
    return () => dialog.close();
  });

  $effect(() => {
    target = null;
    waitingForHost = false;
    return followTourTarget(step, (rect, waiting) => {
      target = rect;
      waitingForHost = waiting;
    });
  });

  async function finish() {
    onfinish();
    await tick();
    requestInputFocus();
  }

  async function move(direction: 1 | -1) {
    if (direction > 0 && last) return finish();
    index = Math.max(0, index + direction);
    await tick();
    primary?.focus();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      void finish();
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    void move(event.key === "ArrowRight" ? 1 : -1);
  }
</script>

<dialog
  bind:this={dialog}
  bind:clientWidth={width}
  bind:clientHeight={height}
  class="no-drag fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-popover-foreground backdrop:bg-transparent"
  aria-labelledby="tour-title"
  aria-describedby="tour-body"
  oncancel={(event) => { event.preventDefault(); void finish(); }}
  onkeydown={onKeydown}
>
  {#if layout.spot}
    {@const spot = layout.spot}
    <div
      aria-hidden="true"
      class="absolute rounded-xl ring-2 ring-white/90 shadow-[0_0_0_200vmax_rgb(0_0_0/0.62)]"
      style:left="{spot.left}px"
      style:top="{spot.top}px"
      style:width="{spot.width}px"
      style:height="{spot.height}px"
    >
      {#if step.id === "complete" && spot.width > 72}
        <div class="flex h-full items-center gap-2 rounded-xl bg-popover px-2.5 text-workspace-chrome">
          <span class="min-w-0 flex-1 truncate">Example session</span>
          <span class="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">
            <Check size={15} strokeWidth={2.5} />
          </span>
        </div>
      {/if}
    </div>
  {:else}
    <div class="absolute inset-0 bg-black/60" aria-hidden="true"></div>
  {/if}

  <div
    bind:offsetWidth={cardWidth}
    bind:offsetHeight={cardHeight}
    class="absolute max-h-[calc(100%-1.5rem)] w-[min(22rem,calc(100%-1.5rem))] overflow-auto rounded-2xl border border-border bg-popover p-4 text-workspace-chrome shadow-2xl"
    style:left="{layout.card.left}px"
    style:top="{layout.card.top}px"
    class:opacity-0={!cardWidth || !cardHeight}
  >
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-2.5 text-xs text-muted-foreground">
        <span class="flex gap-1" aria-hidden="true">
          {#each steps as item, i (item.id)}
            <span class="h-1.5 rounded-full {i === index ? 'w-4 bg-primary' : i < index ? 'w-1.5 bg-primary/60' : 'w-1.5 bg-muted-foreground/25'}"></span>
          {/each}
        </span>
        {index + 1} of {steps.length}
      </div>
      <Button variant="ghost" class="-mr-2 gap-1 text-muted-foreground pointer-coarse:min-h-11" onclick={finish}>
        Exit tour <X />
      </Button>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <h2 id="tour-title" class="mt-2 text-lg font-semibold tracking-tight">{step.title}</h2>
      <p id="tour-body" class="mt-1.5 text-sm leading-5 text-muted-foreground">
        {#if waitingForHost}
          Connect a host here. When it is ready, type your prompt in the box that appears and select Send.
        {:else}
          {step.body}
        {/if}
      </p>
    </div>
    <div class="mt-5 flex flex-wrap items-center gap-1">
      {#if !last}
        <Button variant="ghost" class="-ml-2 text-muted-foreground pointer-coarse:min-h-11" onclick={() => move(1)}>Skip step</Button>
      {/if}
      <div class="ml-auto flex items-center gap-1">
        {#if index > 0}
          <Button variant="ghost" class="pointer-coarse:min-h-11" onclick={() => move(-1)}>Back</Button>
        {/if}
        <Button bind:ref={primary} class="h-9 px-3 pointer-coarse:min-h-11" onclick={() => move(1)}>
          {#if last}Finish <Check />{:else}{step.id === "expand" ? "Show panel" : "Next"} <ArrowRight />{/if}
        </Button>
      </div>
    </div>
  </div>
</dialog>
