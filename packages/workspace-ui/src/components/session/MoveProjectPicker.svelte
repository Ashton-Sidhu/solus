<script lang="ts">
  import { onMount } from "svelte";
  import ProjectPalette from "../projects/ProjectPalette.svelte";
  import * as Popover from "../ui/popover";
  import { FolderOpen, MessageCircle } from "@lucide/svelte";
  import { searchDestinations, type WorkspaceDestination } from "@solus/client-core/project-destination-search";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { foldersStore, projectsStore } from "../../contexts";
  import { matchesSearch } from "../../lib/search-match";
  import ProjectDestinationLabel from "../projects/ProjectDestinationLabel.svelte";
  import * as Command from "../ui/command";
  import ProjectPickerMenu from "../input/ProjectPickerMenu.svelte";
  import { sameHostPath } from "@solus/contracts/host-path";

  let { serverId, destinations, initialPath, isChecking, movingTo, error, anchor, onClose, onMove, onBrowse }: {
    serverId: string;
    anchor: { getBoundingClientRect(): DOMRect } | undefined;
    onClose: () => void;
    error: string;
    destinations: readonly WorkspaceDestination<ProjectItem>[];
    /** The folder the list highlights first. */
    initialPath: string | undefined;
    isChecking: boolean;
    /** The folder a move is in progress to, or undefined when none is. */
    movingTo: string | null | undefined;
    onMove: (path: string | null) => void;
    onBrowse: () => void;
  } = $props();

  let query = $state("");
  const rows = $derived.by(() => {
    const matches = searchDestinations(destinations, query);
    if (query || !initialPath) return matches;
    const dropped = matches.find(row => sameHostPath(row.path, initialPath));
    return dropped ? [dropped, ...matches.filter(row => row !== dropped)] : matches;
  });
  const ambiguousNames = $derived.by(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { name } of destinations) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  });
  const isLoading = $derived(isChecking || foldersStore.projectsLoadingFor(serverId) || projectsStore.isLoading);
  const showsBrowse = $derived(rows.length === 0 || matchesSearch("choose folder browse", query));
  const showsNoProject = $derived(matchesSearch("continue without project", query));

  function openChanged(open: boolean) {
    if (!open && movingTo === undefined) onClose();
  }

  onMount(() => {
    void foldersStore.loadProjectsFor(serverId, serverConnections.apiFor(serverId));
    return projectsStore.watch();
  });
</script>

{#snippet choices()}
  {#if rows.length > 0}
    <Command.Group heading="Your projects">
      {#each rows as { name, path, project } (path)}
        <Command.Item value={path} disabled={movingTo !== undefined} title={path} onSelect={() => onMove(path)}>
          <ProjectDestinationLabel {project} {name} {path} {serverId} moving={movingTo === path} showPath={!anchor || ambiguousNames.has(name)} />
        </Command.Item>
      {/each}
    </Command.Group>
  {:else}
    <p class="px-2.5 py-3 text-center text-xs text-(--solus-text-tertiary)" role="status">
      {isLoading ? "Loading projects…" : query ? "No projects match" : "No other projects on this host"}
    </p>
  {/if}
  {#if !isChecking && (showsBrowse || showsNoProject)}
    <div class="mx-1 my-1.5 h-px bg-(--solus-menu-hairline)"></div>
    {#if showsBrowse}
      <Command.Item disabled={movingTo !== undefined} value="action choose folder" onSelect={onBrowse}>
        <FolderOpen size={13} class="shrink-0 text-(--solus-text-tertiary)" />
        <span class="min-w-0 flex-1 truncate">Choose folder…</span>
      </Command.Item>
    {/if}
    {#if showsNoProject}
      <Command.Item disabled={movingTo !== undefined} value="action no project" onSelect={() => onMove(null)}>
        <MessageCircle size={13} class="shrink-0 text-(--solus-text-tertiary)" />
        <span class="min-w-0 flex-1 truncate">{movingTo === null ? "Moving…" : "Continue without project"}</span>
      </Command.Item>
    {/if}
  {/if}
  {#if error}<p class="px-2 py-1 text-xs text-destructive" role="alert">{error}</p>{/if}
{/snippet}

{#if anchor}
  <Popover.Root open={true} onOpenChange={openChanged}>
    <ProjectPickerMenu bind:query placeholder="Move to project…" customAnchor={anchor} side="bottom" aria-label="Move to project">
      {@render choices()}
    </ProjectPickerMenu>
  </Popover.Root>
{:else}
  <ProjectPalette title="Move to project" bind:query onOpenChange={openChanged}>
    {@render choices()}
  </ProjectPalette>
{/if}
