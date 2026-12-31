<script lang="ts">
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { foldersStore } from "../../contexts/projects/folders.store.svelte";
  import { abbreviateHome } from "../../lib/paths";
  import ProjectBadge from "./ProjectBadge.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";

  let { project, name, path, serverId, showPath = true, moving = false }: {
    project: ProjectItem | null;
    name: string;
    path: string;
    serverId: string;
    showPath?: boolean;
    moving?: boolean;
  } = $props();
</script>

{#if project && !project.folder}
  <span class="inline-flex size-[13px] shrink-0"><ProjectBadge source={project} /></span>
{:else}
  <ProjectFavicon projectKey={project?.folder?.key ?? foldersStore.projectKeyFor(serverId, path)} class="size-[13px]" />
{/if}
<span class="min-w-0 flex-1 truncate">{name}</span>
{#if moving}
  <span class="text-xs text-muted-foreground" role="status">Moving…</span>
{:else if showPath}
  <span class="max-w-[50%] truncate text-xs text-muted-foreground [direction:rtl]"><bdi>{abbreviateHome(path)}</bdi></span>
{/if}
