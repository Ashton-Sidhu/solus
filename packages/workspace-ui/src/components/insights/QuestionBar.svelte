<script lang="ts">
  import { onMount } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade } from "svelte/transition";
  import { liveActivityClock } from "../../lib/shared-clock";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import { Button } from "../ui/button";
  import { questionStatus } from "./lib/answer-status";
  import type { TimeRange } from "./lib/time-range";
  import type { AskedQuestion } from "./insights.store.svelte";

  interface Props {
    asked: AskedQuestion;
    range: TimeRange;
    onStop: () => void;
  }

  let { asked, range, onStop }: Props = $props();

  let bar = $state<HTMLElement | null>(null);
  let queryOpen = $state(false);
  let now = $state(Date.now());
  const seconds = $derived(Math.max(0, Math.floor((now - asked.startedAt) / 1000)));

  onMount(() => {
    bar?.focus({ preventScroll: true });
    return liveActivityClock.subscribe((at) => (now = at));
  });
</script>

<section
  bind:this={bar}
  tabindex="-1"
  class="shrink-0 overflow-hidden rounded-xl bg-foreground text-background outline-none"
  aria-label="Solus is answering your question"
  aria-busy="true"
>
  <div out:fade={{ duration: prefersReducedMotion.current ? 0 : 100 }}>
    <div class="flex min-h-19.5 items-center gap-4 py-3 pr-4 pl-5 @max-[34rem]:gap-3 @max-[34rem]:px-3.5">
      <DotMatrix mark="running" size={22} />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 class="m-0 truncate text-insights-query font-medium" title={asked.question}>{asked.question}</h2>
        <p class="m-0 flex min-w-0 gap-1.5 text-insights-chrome text-background/70">
          <span class="truncate" aria-live="polite">{questionStatus(asked.step, range)}</span>
          <span class="shrink-0 tabular-nums" aria-hidden="true">{seconds} s</span>
        </p>
      </div>
      {#if asked.sql}
        <button
          type="button"
          class="h-7 shrink-0 cursor-pointer rounded-md px-2 text-insights-chrome font-medium text-background/70 outline-none transition-colors hover:text-background focus-visible:outline-2 focus-visible:outline-background @max-[34rem]:hidden"
          aria-expanded={queryOpen}
          onclick={() => (queryOpen = !queryOpen)}>{queryOpen ? "Hide the query" : "Show the query"}</button
        >
      {/if}
      <Button
        size="sm"
        class="bg-background text-insights-chrome text-foreground hover:bg-background/85 focus-visible:ring-background/50 pointer-coarse:min-h-11"
        title="Stop — Esc"
        onclick={onStop}
      >
        <span class="size-2 rounded-[2px] bg-current" aria-hidden="true"></span>
        Stop
      </Button>
    </div>
    {#if queryOpen && asked.sql}
      <pre class="m-0 max-h-60 overflow-auto border-t border-background/15 px-5 py-3 font-mono text-insights-table whitespace-pre-wrap text-background/80 select-text" data-sb>{asked.sql}</pre>
    {/if}
  </div>
</section>
