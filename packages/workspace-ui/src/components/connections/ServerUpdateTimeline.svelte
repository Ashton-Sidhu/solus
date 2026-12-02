<script lang="ts">
  /** A Solus update that runs on a host, as its steps: download, wait for
   *  active work, restart. A bar under the steps fills with the whole update;
   *  the download fills its part by its percent. Under thirty rem of pane only
   *  the current step keeps its label. Nothing moves on its own: the bar and
   *  the steps change only when the host reports a new step or percent. */
  import { Circle, CircleCheck, CircleDot } from "@lucide/svelte";
  import type { ServerUpdateProgress } from "@solus/client-core/server-update-steps";

  let { progress }: { progress: ServerUpdateProgress } = $props();
</script>

<div class="space-y-2">
  <div class="flex items-baseline justify-between gap-3 text-[13px] leading-[1.45]">
    <span class="font-medium text-foreground">Updating to {progress.version}</span>
    <span class="shrink-0 text-muted-foreground tabular-nums">{progress.current}</span>
  </div>
  <ol aria-label="Update steps" class="flex min-w-0 items-center gap-2">
    {#each progress.steps as step, index (step.key)}
      {#if index > 0}
        <li aria-hidden="true" class="h-px min-w-3 flex-1 {step.state === 'pending' ? 'bg-border' : 'bg-(--success)/60'}"></li>
      {/if}
      <li
        aria-current={step.state === "current" ? "step" : undefined}
        class="flex min-w-0 shrink items-center gap-1.5 text-[13px] leading-[1.45] {step.state === 'pending' ? 'text-muted-foreground' : 'text-foreground'}"
      >
        {#if step.state === "done"}<CircleCheck size={14} class="shrink-0 text-(--success)" aria-label="Done" />
        {:else if step.state === "current"}<CircleDot size={14} class="shrink-0 text-(--solus-status-running)" aria-label="Now" />
        {:else}<Circle size={14} class="shrink-0" aria-label="Next" />{/if}
        <span class="truncate {step.state === 'current' ? 'font-medium' : '@max-[30rem]/pane:sr-only'}">{step.label}</span>
      </li>
    {/each}
  </ol>
  <div
    role="progressbar"
    aria-label="Update progress"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(progress.fraction * 100)}
    class="h-1 overflow-hidden rounded-full bg-muted"
  >
    <div
      class="h-full rounded-full bg-(--solus-status-running) transition-[width] duration-500 ease-out motion-reduce:transition-none"
      style:width="{progress.fraction * 100}%"
    ></div>
  </div>
</div>
