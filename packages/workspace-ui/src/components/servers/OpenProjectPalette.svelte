<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { FolderOpen, FolderPlus, GitFork } from "@lucide/svelte";
  import { searchDestinations, workspaceDestinations } from "@solus/client-core/project-destination-search";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { foldersStore, getSettingsContext, projectsStore } from "../../contexts";
  import type { ServerItem } from "../../contexts/connections/servers.store.svelte";
  import { isFolderMissing } from "../../contexts/projects/project-items";
  import { eventMatches } from "../../lib/keybindings/match";
  import { matchesSearch } from "../../lib/search-match";
  import ProjectPalette from "../projects/ProjectPalette.svelte";
  import ProjectDestinationLabel from "../projects/ProjectDestinationLabel.svelte";
  import * as Command from "../ui/command";
  import { classifyCloneInput, cleanPastedCloneCommand } from "./lib/clone-url";
  import { openProjectStore as store } from "./open-project.store.svelte";

  let { machines }: { machines: ServerItem[] } = $props();
  const settings = getSettingsContext();
  let query = $state("");
  const projects = $derived(projectsStore.items.filter((item) => !isFolderMissing(item)));
  const destinations = $derived(machines.map((host) => ({
    host,
    rows: workspaceDestinations({
      projects,
      folders: foldersStore.projectsFor(host.id),
      hostId: projectsStore.hosts.find((entry) => entry.serverId === host.id)?.hostId ?? host.hostId,
      pinnedIds: settings.pinnedProjectIds,
      lastUsedAt: (item) => projectsStore.lastUsedAt(item),
    }),
  })));
  const groups = $derived(destinations.map(({ host, rows }) => ({ host, rows: searchDestinations(rows, query) })));
  const hasProjects = $derived(groups.some((group) => group.rows.length));
  const loading = $derived(projectsStore.isLoading || machines.some((host) => foldersStore.projectsLoadingFor(host.id)));
  const cloneIntent = $derived(classifyCloneInput(query));
  const hasGitUrl = $derived(cloneIntent.kind === "clone-url" || cloneIntent.kind === "owner-repo");
  const clone = $derived(matchesSearch("clone repository git", query) || hasGitUrl);
  const create = $derived(matchesSearch("new project", query));

  const browse = $derived(matchesSearch("browse folders", query) || (!hasProjects && !clone && !create));

  onMount(() => projectsStore.watch());
  $effect(() => {
    const ids = machines.map((host) => host.id);
    untrack(() => {
      for (const id of ids) void foldersStore.loadProjectsFor(id, serverConnections.apiFor(id));
    });
  });

  function shortcut(event: KeyboardEvent) {
    const host = machines.find((machine) => machine.id === store.serverId);
    if (!host || event.isComposing) return;
    if (eventMatches(event, { mod: true, code: "KeyO" })) store.openPaletteAction(host, "browse", query);
    else if (eventMatches(event, { alt: true, code: "KeyN" })) store.openPaletteAction(host, "new", query);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<svelte:window onkeydowncapture={shortcut} />
<ProjectPalette title="Open project" oninputcapture={cleanPastedCloneCommand} bind:query onOpenChange={(open) => { if (!open) store.dismiss(); }}>
  {#each groups as { host, rows } (host.id)}
    {#if rows.length}
      <Command.Group heading={machines.length > 1 ? host.label : "Your projects"}>
        {#each rows as { name, path, project } (path)}
          <Command.Item value={JSON.stringify([host.id, path])} title={path} onSelect={() => store.chooseKnownFolder(host, path)}>
            <ProjectDestinationLabel {project} {name} {path} serverId={host.id} />
          </Command.Item>
        {/each}
      </Command.Group>
    {/if}
  {/each}
  {#if !hasProjects}
    <p class="px-3 py-3 text-xs text-muted-foreground" role="status">
      {loading ? "Loading projects…" : !machines.length ? "Connect a host to open a project." : query ? "No matching projects" : "No known projects"}
    </p>
  {/if}
  {#if browse || clone || create}
    {#each machines as host (host.id)}
      <Command.Group heading={machines.length > 1 ? `On ${host.label}` : undefined} value={`actions:${host.id}`} class="mt-1 border-t border-(--solus-menu-hairline) pt-1">
        {#if browse}
          <Command.Item value={`browse:${host.id}`} onSelect={() => store.openPaletteAction(host, "browse", query)}><FolderOpen size={14} /> Browse folders…</Command.Item>
        {/if}
        {#if clone}
          <Command.Item value={`clone:${host.id}`} onSelect={() => store.openPaletteAction(host, "clone", query)}><GitFork size={14} /> Clone repository…</Command.Item>
        {/if}
        {#if create}
          <Command.Item value={`new:${host.id}`} onSelect={() => store.openPaletteAction(host, "new", query)}><FolderPlus size={14} /> New project…</Command.Item>
        {/if}
      </Command.Group>
    {/each}
  {/if}
</ProjectPalette>
