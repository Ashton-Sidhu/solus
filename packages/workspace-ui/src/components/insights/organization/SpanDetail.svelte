<script lang="ts">
  import { spanFacts, spanLane } from "../lib/organization-insights";
  import type { WaterfallRow } from "../lib/waterfall";

  /** The selected span: when it ran, how it ended, where it worked, and the command it ran. */
  interface Props {
    row: WaterfallRow;
  }

  let { row }: Props = $props();
  const lane = $derived(spanLane(row));
  const detail = $derived(spanFacts(row));
</script>

<section class="flex flex-col gap-4" aria-label="Selected span">
  <div class="flex flex-col gap-1">
    <span class="text-[12px] leading-4 text-muted-foreground">Selected span</span>
    <div class="flex min-w-0 items-baseline gap-2">
      <span class={["truncate leading-6 font-semibold text-foreground", lane.isTool ? "font-mono text-[16px]" : "text-[16px]"]}>{lane.name}</span>
      <span class="shrink-0 text-[13px] leading-6 text-muted-foreground">{detail.range}</span>
    </div>
  </div>
  <dl class="flex flex-col">
    {#each detail.facts as fact (fact.label)}
      <div class="flex justify-between gap-4 border-b border-(--hairline) py-1.75">
        <dt class="shrink-0 text-[13px] leading-4 text-muted-foreground">{fact.label}</dt>
        <dd
          class={[
            "min-w-0 truncate text-right font-mono text-[12px] leading-4",
            fact.tone === "live" ? "text-(--solus-status-live)" : fact.tone === "failure" ? "text-(--failure)" : "text-foreground",
          ]}
          title={fact.value}
        >
          {fact.value}
        </dd>
      </div>
    {/each}
  </dl>
  {#if detail.command}
    <div class="flex flex-col gap-1.5">
      <span class="text-[12px] leading-4 text-muted-foreground">Command</span>
      <pre class="overflow-x-auto rounded-md bg-(--wash-2) px-3 py-2.5 font-mono text-[12px] leading-4.5 whitespace-pre-wrap text-foreground">{detail.command}</pre>
    </div>
  {/if}
</section>
