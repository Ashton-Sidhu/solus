<script lang="ts">
  import { untrack } from "svelte";
  import { RUN_STATUS_LABELS } from "@solus/contracts/service-runs";
  import { exactTime, timeAgo } from "./lib/service-time";
  import { Button } from "../../ui/button";
  import { serviceInstallationsStore as store, type ServicesScope } from "./service-installations.store.svelte";

  let { installationId, scope }: { installationId: string; scope: ServicesScope } = $props();

  const view = $derived(store.lastRuns(scope, installationId));

  $effect(() => {
    const next = { scope, installationId };
    untrack(() => void store.loadLastRuns(next.scope, next.installationId));
  });
</script>

<svelte:window onfocus={() => void store.loadLastRuns(scope, installationId)} />

{#if view.status === "loading"}
  <p class="text-[13px] text-muted-foreground" role="status">Loading the last runs…</p>
{:else if view.status === "failed"}
  <div class="flex flex-wrap items-center gap-3 text-[13px]" role="alert">
    <span class="text-destructive">{view.message}</span>
    <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => void store.loadLastRuns(scope, installationId)}>Retry</Button>
  </div>
{:else if view.runs.length === 0}
  <p class="text-[13px] text-muted-foreground">The service started no work yet.</p>
{:else}
  <ul class="flex flex-col gap-1.5 text-[13px] leading-[1.45]" aria-label="Last runs">
    {#each view.runs as run (run.id)}
      <li class="flex flex-wrap gap-x-3">
        <span class="text-foreground">{RUN_STATUS_LABELS[run.status]}</span>
        <time class="text-muted-foreground" datetime={run.createdAt} title={exactTime(run.createdAt)}>{timeAgo(run.createdAt)}</time>
        {#if run.error?.detail}
          <span class="basis-full break-words text-(--solus-text-secondary)">{run.error.detail}</span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
