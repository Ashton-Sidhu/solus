<script lang="ts" generics="Step extends { title: string; hint?: string; state: StepRailState }">
  import type { Snippet } from "svelte";
  import { TimelineStep } from "../ui/timeline";
  import { timelineEntry, type StepRailState } from "./lib/step-rail";

  let {
    steps,
    detail,
    trailing,
  }: {
    steps: Step[];
    detail?: Snippet<[Step, number]>;
    trailing?: Snippet<[Step, number]>;
  } = $props();
</script>

<ol class="flex flex-col">
  {#each steps as step, index (index)}
    {#snippet stepDetail()}{@render detail?.(step, index)}{/snippet}
    {#snippet stepTrailing()}{@render trailing?.(step, index)}{/snippet}
    <TimelineStep
      layout="compact"
      entry={timelineEntry(step.state, index + 1)}
      copy={{ title: step.title, detail: step.hint }}
      isLast={index === steps.length - 1}
      body={detail ? stepDetail : undefined}
      trailing={trailing ? stepTrailing : undefined}
    />
  {/each}
</ol>
