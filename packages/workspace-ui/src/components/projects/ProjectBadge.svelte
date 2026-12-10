<script lang="ts">
  import { FolderGit2 as ProjectBadgeIcon } from "@lucide/svelte";
  import { projectFolders } from "@solus/client-core/project-folders";
  import { hasManyFolders, type ProjectIconSource } from "@solus/client-core/project-icon";
  import { projectMark } from "@solus/contracts/project-badge";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import ProjectTile from "../ui/ProjectTile.svelte";
  import { tileFolderOf } from "./lib/tile-folder";

  let { source }: { source: ProjectIconSource } = $props();

  const mark = $derived(projectMark(source));
  const folders = $derived(projectFolders({ repositories: source.repositories, roots: projectsStore.keyedRoots(source.roots) }));
</script>

{#if mark.emoji || mark.letters}
  <ProjectTile
    {mark}
    folders={folders.map((folder) => tileFolderOf(folder, (hostId) => projectsStore.hostOf(hostId)))}
    hasManyFolders={hasManyFolders(folders)}
    showsFavicon={!source.badge}
  />
{:else}
  <ProjectBadgeIcon size="100%" class="text-(--solus-text-tertiary)" />
{/if}
