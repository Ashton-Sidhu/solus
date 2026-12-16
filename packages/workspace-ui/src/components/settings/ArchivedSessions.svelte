<script lang="ts">
  import { tick } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { settingsDefinitions } from "@solus/client-core/settings-definitions";
  import { getSessionSidebarStore } from "../../contexts";
  import type { SessionListTarget } from "../../contexts/workspace/session-list.store.svelte";
  import { setListedSessionArchived } from "../session/lib/session-actions";
  import { Button } from "../ui/button";
  import { SearchField } from "../ui/search-field";
  import SettingsRow from "./SettingsRow.svelte";
  import { SessionArchive } from "./lib/archived-sessions.store.svelte";

  let { hosts }: { hosts: { serverId: string; label: string }[] } = $props();
  const sidebar = getSessionSidebarStore();
  const archive = new SessionArchive();
  const restoring = new SvelteSet<string>();
  let open = $state(false);
  let query = $state("");
  let input = $state<HTMLInputElement | null>(null);
  let refresh = $state(0);
  let limit = $state(50);
  const results = $derived(archive.matches(query, limit));

  $effect(() => {
    if (!open) return;
    void refresh;
    return archive.watch(hosts);
  });

  async function toggle() {
    open = !open;
    query = "";
    limit = 50;
    if (open) {
      await tick();
      input?.focus();
    }
  }

  function clear(event: KeyboardEvent) {
    if (event.key !== "Escape" || !query || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    query = "";
    input?.focus();
  }

  async function restore(target: SessionListTarget) {
    restoring.add(target.sessionId);
    if (await setListedSessionArchived(sidebar, target, false)) {
      archive.remove(target.serverId, target.sessionId);
      input?.focus();
    }
    restoring.delete(target.sessionId);
  }
</script>

<SettingsRow {...settingsDefinitions["sessions.archive"]} bodyVisible={open}>
  {#snippet control()}
    <Button variant="outline" size="sm" aria-expanded={open} onclick={toggle}>
      {open ? "Hide archive" : "Show archive"}
    </Button>
  {/snippet}
  {#snippet body()}
    <div role="presentation" onkeydown={clear} class="flex text-workspace-chrome">
      <SearchField bind:ref={input} bind:value={query} placeholder="Search archived sessions" />
    </div>
    {#if !archive.hasSource && !archive.failed}
      <p class="pt-3 text-sm text-muted-foreground" role="status">Connect to a host to see archived sessions.</p>
    {:else if archive.failed}
      <div class="flex items-center justify-between gap-2 pt-3 text-sm" role="alert">
        Could not load every archive.
        <Button variant="outline" size="sm" onclick={() => refresh++}>Try again</Button>
      </div>
    {/if}
    {#if archive.loading}
      <p class="pt-3 text-sm text-muted-foreground" role="status">Loading archived sessions…</p>
    {:else if !results.groups.size && !archive.failed && archive.hasSource}
      <p class="pt-3 text-sm text-muted-foreground" role="status">
        {query.trim() ? "No matching sessions" : "No archived sessions"}
      </p>
    {/if}
    {#each results.groups as [key, rows] (key)}
      {@const group = rows[0]}
      <div class="mt-4">
        <h4 class="flex items-baseline justify-between gap-3 text-sm font-medium">
          <span class="truncate" title={group.project}>{group.project}</span>
          <span class="max-w-1/2 truncate text-xs font-normal text-muted-foreground" title={group.hostLabel}>{group.hostLabel}</span>
        </h4>
        <p class="mb-1 truncate text-xs text-muted-foreground" title={group.path}>{group.path}</p>
        {#each rows as row (row.target.sessionId)}
          <div class="flex items-center justify-between gap-3 border-t border-(--hairline) py-1.5 text-workspace-chrome">
            <span class="truncate" title={row.title}>{row.title}</span>
            <Button variant="ghost" size="sm" aria-label={`Restore ${row.title}`}
              disabled={restoring.has(row.target.sessionId)} onclick={() => restore(row.target)}>Restore</Button>
          </div>
        {/each}
      </div>
    {/each}
    {#if results.more}
      <Button variant="outline" size="sm" onclick={() => limit += 50}>Show more</Button>
    {/if}
  {/snippet}
</SettingsRow>
