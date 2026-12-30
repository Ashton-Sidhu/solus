<script lang="ts">
  import { untrack } from "svelte";
  import { linkSettingsSummary, sharedSessionTitle } from "@solus/client-core/share-link-summary";
  import { Button } from "../ui/button";
  import { sharedSessionsStore } from "./shared-sessions.store.svelte";

  let { serverId }: { serverId: string } = $props();

  const ROWS_SHOWN = 5;
  const ROWS_STEP = 20;
  let rowsLimit = $state(ROWS_SHOWN);

  const shared = $derived(sharedSessionsStore.byServer.get(serverId));
  const links = $derived(shared?.state === "ready" ? shared.links : []);
  const shownCount = $derived(Math.min(links.length, rowsLimit));
  const hiddenCount = $derived(links.length - shownCount);

  $effect(() => {
    const targetServerId = serverId;
    return untrack(() => sharedSessionsStore.watch(targetServerId));
  });
</script>

<section class="flex flex-col gap-1" aria-labelledby="shared-sessions-title" data-testid="shared-sessions">
  <div class="flex min-w-0 flex-col gap-1 border-b border-border pb-3">
    <h2 id="shared-sessions-title" class="text-[0.9375rem] leading-4.5 font-semibold text-(--solus-text-primary)">Shared sessions</h2>
    <p class="text-[0.8125rem] leading-[1.45] text-(--solus-text-tertiary)">Sessions that anyone with the link can open. Stop sharing ends the link and disconnects its guests.</p>
  </div>

  {#if shared?.state === "error"}
    <div class="flex items-center justify-between gap-4 py-3">
      <p role="alert" class="min-w-0 text-[0.8125rem] text-(--solus-status-error)">Could not read the shared sessions.</p>
      <Button variant="outline" size="sm" class="shrink-0 pointer-coarse:min-h-11" onclick={() => void sharedSessionsStore.load(serverId)}>Try again</Button>
    </div>
  {:else if shared?.state !== "ready"}
    <p class="py-3 text-[0.8125rem] text-(--solus-text-tertiary)">Reading shared sessions…</p>
  {:else if links.length === 0}
    <p class="py-3 text-[0.8125rem] text-(--solus-text-tertiary)">No session is shared by link.</p>
  {:else}
    {#each links.slice(0, shownCount) as link (link.linkId)}
      {@const title = sharedSessionTitle(link)}
      {@const isStopping = sharedSessionsStore.stopping.has(link.linkId)}
      <div class="flex items-center gap-3 border-b border-border py-3 last:border-b-0">
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="truncate text-[0.875rem] leading-4.5 font-medium text-(--solus-text-primary)" {title}>{title}</span>
          <span class="truncate text-[0.8125rem] leading-4 text-(--solus-text-tertiary)">{linkSettingsSummary(link, shared.readAt)}</span>
        </span>
        <Button variant="destructive" size="sm" class="shrink-0 pointer-coarse:min-h-11" disabled={isStopping} aria-label={`Stop sharing ${title}`} onclick={() => void sharedSessionsStore.stopSharing(serverId, link)}>
          {isStopping ? "Stopping…" : "Stop sharing"}
        </Button>
      </div>
    {/each}
    {#if links.length > ROWS_SHOWN}
      <div class="pt-2">
        <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" onclick={() => (rowsLimit = hiddenCount > 0 ? shownCount + ROWS_STEP : ROWS_SHOWN)}>
          {hiddenCount > ROWS_STEP ? `Show ${ROWS_STEP} more of ${hiddenCount}` : hiddenCount > 0 ? `Show ${hiddenCount} more` : "Show fewer"}
        </Button>
      </div>
    {/if}
  {/if}
</section>
