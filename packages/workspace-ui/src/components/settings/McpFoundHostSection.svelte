<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { Button } from "../ui/button";
  import { Checkbox } from "../ui/checkbox";
  import { toasts } from "../../lib/toasts";
  import McpFoundBatchDialog from "./McpFoundBatchDialog.svelte";
  import { ChevronRight, LoaderCircle, Monitor, TriangleAlert } from "@lucide/svelte";
  import type { FoundPlace, FoundServer } from "@solus/contracts/integration-types";
  import { ALL_FOUND_ADDED_TEXT, NO_FOUND_SERVERS_TEXT, configFileLabel, portScanUnavailableText } from "@solus/contracts/integrations/found-server-labels";
  import type { FoundBatch, McpFound } from "../../contexts/mcp";
  import McpFoundRow from "./McpFoundRow.svelte";

  interface Props {
    found: McpFound;
    hostLabel: string;
    isOffline: boolean;
    isRefreshing: boolean;
    canOpenFiles: boolean;
    onReview: (server: FoundServer) => void;
    onOpen: (place: FoundPlace) => void;
  }
  let { found, hostLabel, isOffline, isRefreshing, canOpenFiles, onReview, onOpen }: Props = $props();

  const labelId = $props.id();
  const bodyId = `${labelId}-servers`;
  let isOpen = $state(true);
  const selected = new SvelteMap<string, string>();
  const rows = $derived(found.notAdded);
  const available = $derived(rows.filter(server => server.state === "new"));
  const chosen = $derived(available.filter(server => selected.get(server.foundId) === server.fingerprint));
  const allSelected = $derived(available.length > 0 && chosen.length === available.length);
  let review = $state.raw<FoundBatch | null>(null);
  let disposed = false;
  const busy = $derived(!!found.batch);
  const selectable = $derived(available.length > 1 || chosen.length > 0 || busy);
  const disabled = $derived(isOffline || busy || !!found.adding || !!found.changing);
  const testing = $derived(chosen.some(server => found.tests.get(server.foundId)?.kind === "running"));

  onDestroy(() => { disposed = true; });

  function toggleAll() {
    const clear = allSelected;
    selected.clear();
    if (!clear) for (const server of available) selected.set(server.foundId, server.fingerprint);
  }

  async function confirm(useValues: ReadonlySet<string>) {
    if (!review || disabled) return;
    const batch = review;
    review = null;
    const { added, needsValues } = await found.runBatch(batch, useValues, () => !disposed && !isOffline);
    for (const id of added) selected.delete(id);
    if (added.size) {
      toasts.success(`Added ${added.size} ${added.size === 1 ? "server" : "servers"} on ${hostLabel}.${needsValues ? " Enter missing values under Installed." : ""}`);
    }
  }
</script>

{#snippet placeholderRows(count: number)}
  {#each { length: count } as _, index (index)}
    <li class="flex items-center gap-3.5 py-1.5" aria-hidden="true">
      <span class="size-8 shrink-0 rounded-lg bg-muted"></span>
      <div class="flex flex-1 flex-col gap-1.5">
        <span class="h-3.5 w-2/5 rounded bg-muted"></span>
        <span class="h-3 w-3/4 rounded bg-muted"></span>
      </div>
      <span class="h-8 w-20 shrink-0 rounded-lg bg-muted"></span>
    </li>
  {/each}
{/snippet}

<section class="min-w-0" aria-labelledby={labelId} data-testid="mcp-found-host">
  <h3 id={labelId}>
    <button type="button" class="flex w-full min-w-0 items-center gap-2 overflow-hidden rounded-md py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/60 motion-reduce:transition-none pointer-coarse:min-h-11"
      aria-expanded={isOpen} aria-controls={bodyId} onclick={() => (isOpen = !isOpen)}>
      <Monitor size={16} class="shrink-0 text-(--solus-text-secondary)" aria-hidden="true" />
      <span class="truncate text-chrome-dense font-medium text-muted-foreground">{hostLabel}</span>
      {#if found.loading && !isOffline}
        <LoaderCircle size={14} class="shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" /><span class="sr-only">Reading its config files</span>
      {:else if !found.error && !found.isUnsupported}
        <span class="shrink-0 text-chrome-dense leading-5 tabular-nums text-muted-foreground">{rows.length} {rows.length === 1 ? "entry" : "entries"}</span>
      {/if}
      <ChevronRight size={16} class="ml-auto shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none {isOpen ? 'rotate-90' : ''}" aria-hidden="true" />
    </button>
  </h3>
  {#if isOpen}
    <div id={bodyId} class="min-w-0">
      {#if isOffline && (found.loading || found.error)}
        <p class="py-5 text-center text-workspace-chrome text-muted-foreground">Its servers show when the connection returns.</p>
      {:else if found.loading}
        <ul aria-busy="true" aria-label="Servers found on {hostLabel}">{@render placeholderRows(2)}</ul>
      {:else if found.isUnsupported}
        <p class="py-5 text-center text-workspace-chrome text-muted-foreground">{hostLabel} is older than this view. Update Solus on it to find its MCP servers.</p>
      {:else if found.error}
        <p role="alert" class="py-4 text-workspace-chrome text-(--solus-status-error)">{found.error}</p>
      {:else}
        {#if rows.length === 0}
          <p class="py-5 text-center text-workspace-chrome text-muted-foreground">{found.servers.length ? ALL_FOUND_ADDED_TEXT : NO_FOUND_SERVERS_TEXT}</p>
        {:else}
          {#if selectable}
            <div class="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 py-1">
              <label class="mr-auto flex items-center gap-3 text-chrome-dense text-muted-foreground pointer-coarse:min-h-11">
                <Checkbox checked={allSelected} indeterminate={chosen.length > 0 && !allSelected} {disabled}
                  onCheckedChange={toggleAll} aria-label="Select all new servers on {hostLabel}" />
                {chosen.length ? `${chosen.length} selected` : "Select all"}
              </label>
              {#if found.batch}
                {@const batch = found.batch}
                <span role="status" class="text-chrome-dense text-muted-foreground">{batch.action === "add" ? "Adding" : "Testing"} {batch.current} of {batch.total}</span>
                <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" disabled={batch.stopping} onclick={() => { batch.stopping = true; }}>{batch.stopping ? "Stopping…" : "Stop"}</Button>
              {:else if chosen.length}
                <Button variant="ghost" size="sm" class="pointer-coarse:min-h-11" onclick={() => selected.clear()}>Clear</Button>
                {#if found.mayChange}
                  <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" disabled={disabled || testing} onclick={() => { review = { action: "test", servers: chosen }; }}>Test selected</Button>
                {/if}
                <Button size="sm" class="pointer-coarse:min-h-11" disabled={disabled || testing} onclick={() => { review = { action: "add", servers: chosen }; }}>Add selected</Button>
              {/if}
            </div>
          {/if}
          <ul class="transition-opacity motion-reduce:transition-none {isRefreshing ? 'opacity-60' : ''}" aria-label="Servers found on {hostLabel}">
            {#each rows as server (server.foundId)}
              <McpFoundRow {server} {hostLabel} isOffline={isOffline || busy}
                {selectable}
                checked={server.state === "new" && selected.get(server.foundId) === server.fingerprint}
                onSelect={(checked) => {
                  if (checked) selected.set(server.foundId, server.fingerprint);
                  else selected.delete(server.foundId);
                }}
                error={found.addErrors.get(server.foundId)} isAdding={found.adding === server.foundId} isChanging={found.changing === server.foundId}
                mayChange={found.mayChange} {canOpenFiles} test={found.tests.get(server.foundId)}
                {onReview} onTest={(next) => found.test(next)} onCloseTest={(next) => found.closeTest(next.foundId)}
                {onOpen} onChange={(next, place, change) => found.change(next, place, change)} />
            {/each}
          </ul>
        {/if}
        {#if found.portScan?.state === "unavailable"}
          <p class="flex items-start gap-2 pb-3 text-chrome-dense text-muted-foreground">
            <TriangleAlert size={14} class="mt-0.5 shrink-0" aria-hidden="true" />{portScanUnavailableText(found.portScan.reason)}
          </p>
        {/if}
        {#each found.problems as file (file.path)}
          <p class="flex items-start gap-2 pb-3 text-chrome-dense text-muted-foreground">
            <TriangleAlert size={14} class="mt-0.5 shrink-0" aria-hidden="true" />{configFileLabel(file.file)} ({file.path}) was not read. {file.problem}
          </p>
        {/each}
      {/if}
    </div>
  {/if}
</section>

{#if review}
  <McpFoundBatchDialog batch={review} {hostLabel} disabled={disabled || testing}
    onClose={() => { review = null; }} onConfirm={confirm} />
{/if}
