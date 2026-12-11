<script lang="ts">
  import { Button } from "../ui/button";
  import { questionFailure } from "./lib/answer-status";
  import type { TimeRange } from "./lib/time-range";
  import type { AskedQuestion } from "./insights.store.svelte";

  interface Props {
    asked: AskedQuestion;
    range: TimeRange;
    error: string;
    onAskAgain: () => void;
    onWriteSql: () => void;
  }

  let { asked, range, error, onAskAgain, onWriteSql }: Props = $props();
</script>

<section
  class="flex shrink-0 flex-col gap-3 rounded-xl bg-card px-4 py-3.5 shadow-[shadow:var(--insights-card-shadow)]"
  aria-label="Your question has no answer"
>
  <div class="flex flex-col gap-1" role="alert">
    <h2 class="m-0 text-insights-query font-medium text-pretty text-foreground">{questionFailure(asked.step, range)}</h2>
    <p class="m-0 text-insights-chrome leading-relaxed wrap-anywhere text-(--failure)">{error}</p>
  </div>
  {#if asked.sql}
    <pre class="m-0 max-h-60 overflow-auto rounded-lg bg-[var(--wash-1)] px-3 py-2 font-mono text-insights-table whitespace-pre-wrap text-muted-foreground select-text" data-sb>{asked.sql}</pre>
  {/if}
  <div class="flex flex-wrap items-center gap-2">
    <Button variant="outline" size="xs" class="text-foreground" onclick={onAskAgain}>Ask again</Button>
    <Button variant="ghost" size="xs" class="text-foreground" onclick={onWriteSql}>Write SQL instead</Button>
  </div>
</section>
