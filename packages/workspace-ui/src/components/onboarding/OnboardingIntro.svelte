<script lang="ts">
  import { onMount } from "svelte";
  import { LOADING_MARK } from "../../lib/boot-splash";
  import { keepLoadingMarkInPhase } from "../../lib/loading-mark";
  import { playIntro } from "./lib/intro-sequence";

  let { onend }: { onend: () => void } = $props();

  let cover = $state<HTMLDivElement | null>(null);
  let mark = $state<HTMLSpanElement | null>(null);
  let word = $state<HTMLSpanElement | null>(null);
  let line = $state<HTMLParagraphElement | null>(null);

  onMount(() => {
    if (!cover || !mark || !word || !line) return;
    keepLoadingMarkInPhase(mark);
    const playing = new AbortController();
    void playIntro({ cover, mark, word, line }, playing.signal).then((hasEnded) => {
      if (hasEnded) onend();
    });
    return () => playing.abort();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  bind:this={cover}
  class="fixed inset-0 z-30 flex flex-col items-center justify-center gap-4.5 bg-(--solus-edge-bg)"
  role="presentation"
  onclick={onend}
>
  <div class="flex items-center gap-4">
    <span bind:this={mark} class="size-14 shrink-0 *:size-full">{@html LOADING_MARK}</span>
    <span bind:this={word} class="text-[48px] leading-13 font-semibold tracking-[-0.035em] text-(--solus-text-primary) opacity-0">Solus</span>
  </div>
  <p bind:this={line} class="m-0 text-[16px] leading-6 text-(--solus-text-tertiary) opacity-0">Direct your agents from anywhere.</p>
</div>
