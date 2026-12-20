<script lang="ts">
  import { onMount, tick } from "svelte";
  import { ArrowRight, Check, ChevronLeft, PanelLeft, Settings, UserRound, X } from "@lucide/svelte";
  import { tourLayout } from "@solus/client-core/tour-layout";
  import { DEFAULT_CLOUD_ORIGIN } from "@solus/contracts/cloud-address";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { accountStore, getWorkspaceContext } from "../../contexts";
  import { isChatRun } from "../../contexts/workspace/run-location";
  import { frameChrome } from "../layout/frame-chrome.store.svelte";
  import { availableTourSteps, followTourTarget, hasPanelTarget, type TourTarget } from "./lib/workspace-tour";

  let { onfinish }: { onfinish: () => void } = $props();
  let steps = $state.raw(availableTourSteps(isChatRun(getWorkspaceContext().activeRun)));
  let index = $state(0);
  const step = $derived(steps[index]);
  const previewPanel = $derived(step.id === "context" || step.id === "files" || step.id === "browser");
  const last = $derived(index === steps.length - 1);
  let dialog: HTMLDialogElement;
  let primary: HTMLButtonElement | null = $state(null);
  let width = $state(0);
  let height = $state(0);
  let cardWidth = $state(0);
  let cardHeight = $state(0);
  let waitingForHost = $state(false);
  let measured = $state(false);
  let target = $state.raw<TourTarget | null>(null);
  const layout = $derived(tourLayout(
    { left: 12, top: 12, width: width - 24, height: height - 24 },
    target, { width: cardWidth, height: cardHeight }, target?.spaceBelow,
  ));

  onMount(() => {
    dialog.showModal();
    primary?.focus();
    return () => dialog.close();
  });

  $effect(() => {
    if (!previewPanel) return;
    frameChrome.previewProjectPanel = true;
    return () => { frameChrome.previewProjectPanel = false; };
  });

  $effect(() => {
    measured = false;
    return followTourTarget(step, (rect, waiting) => {
      measured = true;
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
    if (direction > 0 && step.id === "context") steps = steps.filter(hasPanelTarget);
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
    {#key step.target}
      <div
        aria-hidden="true"
        class="spotlight absolute overflow-hidden {step.id === 'prompt' ? 'rounded-[22px]' : 'rounded-xl'}"
        style:left="{spot.left}px"
        style:top="{spot.top}px"
        style:width="{spot.width}px"
        style:height="{spot.height}px"
      >
        {#if step.id === "sessions" && spot.width > 96 && spot.height >= 52}
          <div class="absolute inset-x-0 bottom-0 flex h-13 items-center gap-2 bg-sidebar px-2.5 text-workspace-chrome">
            <div class="min-w-0 flex-1">
              <div class="truncate font-medium">Weekly plan</div>
              <div class="truncate text-chrome-dense text-muted-foreground">Example session</div>
            </div>
            <span class="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 duration-200">
              <Check size={15} strokeWidth={2.5} />
            </span>
          </div>
        {/if}
      </div>
    {/key}
  {:else}
    <div class="absolute inset-0 bg-(--tour-dim)" aria-hidden="true"></div>
  {/if}

  <div aria-live="polite" aria-atomic="true">
    {#key step.id}
      <div
        class="absolute w-[min(21rem,calc(100%-1.5rem))] rounded-2xl bg-popover text-workspace-chrome shadow-[0_3px_8px_rgb(0_0_0/0.08),0_16px_48px_-12px_rgb(0_0_0/0.30)] dark:ring-1 dark:ring-white/10"
        class:tip={measured && cardWidth && cardHeight}
        class:opacity-0={!measured || !cardWidth || !cardHeight}
        style:left="{layout.card.left}px"
        style:top="{layout.card.top}px"
        style:transform-origin={layout.pointer ? `${layout.pointer.left}px ${layout.pointer.top}px` : "center"}
      >
        {#if layout.pointer}
          <span
            class="absolute size-3.5 -translate-1/2 rotate-45 rounded-[3px] bg-popover"
            style:left="{layout.pointer.left}px"
            style:top="{layout.pointer.top}px"
            aria-hidden="true"
          ></span>
        {/if}
        <div
          bind:offsetWidth={cardWidth}
          bind:offsetHeight={cardHeight}
          style:max-height="{layout.maxHeight}px"
          class="relative overflow-auto rounded-2xl px-5 pt-4 pb-4"
        >
          <div class="flex h-5 items-center justify-between">
            <span class="flex items-center gap-1" aria-hidden="true">
              {#each steps as item, i (item.id)}
                <span class="h-1 w-3.5 rounded-full {i <= index ? 'bg-primary' : 'bg-foreground/10'}"></span>
              {/each}
            </span>
            <Button variant="ghost" size="icon-sm" class="-mr-2 text-muted-foreground pointer-coarse:size-11" aria-label="Exit tour" title="Exit tour (Esc)" onclick={finish}>
              <X class="size-4" />
            </Button>
          </div>
          <h2 id="tour-title" class="mt-2 text-[17px] leading-6 font-semibold tracking-[-0.02em]">
            <span class="sr-only">Step {index + 1} of {steps.length}. </span>{step.title}
          </h2>
          <p id="tour-body" class="mt-1 text-sm leading-[1.45] text-pretty text-(--solus-text-secondary)">
            {#if waitingForHost}
              Connect a host here. Then type your prompt and select Send.
            {:else if step.id === "sessions"}
              <span class="pointer-coarse:hidden">{step.body}</span>
              <span class="hidden pointer-coarse:inline">Each chat is a session. Use Search to find one. Choose Mark Done from its menu to move it to Completed.</span>
            {:else if step.id === "context"}
              Use <PanelLeft class="inline-block align-text-bottom" size={16} mirrored aria-hidden="true" /><span class="sr-only">the panel button</span> at the top right to open this panel. {step.body}
            {:else if step.id === "settings"}
              <Settings class="inline-block align-text-bottom" size={16} aria-hidden="true" /> {step.body}
              <span class="mt-2 block">
                {#if accountStore.isSignedIn}
                  <UserRound class="inline-block align-text-bottom" size={16} aria-hidden="true" /> Select the profile icon to manage your Solus Cloud account.
                {:else if accountStore.state.kind === "signing-in"}
                  Finish signing in to Solus Cloud in your browser.
                {:else if accountStore.isAvailable}
                  <UserRound class="inline-block align-text-bottom" size={16} aria-hidden="true" /> Open Account and choose Sign in to connect to Solus Cloud.
                {:else}
                  Sign in to Solus Cloud at {new URL(DEFAULT_CLOUD_ORIGIN).host}.
                {/if}
              </span>
            {:else}
              {step.body}
            {/if}
          </p>
          <div class="mt-4 flex flex-wrap items-center gap-1">
            {#if !last}
              <Button variant="ghost" class="-ml-2 text-muted-foreground pointer-coarse:min-h-11" onclick={() => move(1)}>Skip step</Button>
            {/if}
            <div class="ml-auto flex items-center gap-1.5">
              {#if index > 0}
                <Button variant="ghost" size="icon" class="pointer-coarse:size-11" title="Back" aria-label="Back" onclick={() => move(-1)}>
                  <ChevronLeft class="size-4" />
                </Button>
              {/if}
              <Button bind:ref={primary} class="h-8.5 gap-2 pr-2.5 pl-3.5 hover:bg-primary/90 pointer-coarse:min-h-11" onclick={() => move(1)}>
                {#if last}Finish <Check />{:else}Next <ArrowRight />{/if}
              </Button>
            </div>
          </div>
        </div>
      </div>
    {/key}
  </div>
</dialog>

<style>
  dialog {
    --tour-dim: rgb(18 17 16 / 46%);
  }

  :global(.dark) dialog {
    --tour-dim: rgb(0 0 0 / 58%);
  }

  .spotlight {
    box-shadow: 0 0 0 1.5px rgb(255 255 255 / 75%), 0 0 0 5px rgb(255 255 255 / 10%), 0 0 0 200vmax var(--tour-dim);
  }

  @media (prefers-reduced-motion: no-preference) {
    .spotlight {
      animation: reveal 200ms ease-out;
    }

    .tip {
      animation: appear 200ms cubic-bezier(0.2, 0, 0, 1) 50ms backwards;
    }
  }

  @keyframes reveal {
    from { background-color: var(--tour-dim); }
  }

  @keyframes appear {
    from { opacity: 0; transform: scale(0.96); }
  }
</style>
