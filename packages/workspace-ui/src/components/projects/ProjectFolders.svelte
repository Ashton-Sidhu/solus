<script lang="ts">
  import { projectMark } from "@solus/contracts/project-badge";
  import { projectFoldersHere, type ProjectFolder } from "@solus/client-core/project-folders";
  import type { ProjectFolderScan } from "@solus/contracts/projects";
  import { projectHereText, type ProjectRepository } from "@solus/contracts/shared-projects";
  import { getWorkspaceContext } from "../../contexts";
  import { projectsStore, type ProjectSaveResult } from "../../contexts/projects/projects.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { abbreviateHome } from "../../lib/paths";
  import { isFolderMissing, type ProjectItem } from "../../contexts/projects/project-items";
  import { Button } from "../ui/button";
  import { tileFolderOf } from "../projects/lib/tile-folder";
  import ProjectTile from "../ui/ProjectTile.svelte";
  import ProjectFolderAdd from "./ProjectFolderAdd.svelte";
  import ProjectFolderMenu from "./ProjectFolderMenu.svelte";
  import ProjectRow from "./ProjectRow.svelte";
  import ProjectSection from "./ProjectSection.svelte";
  import { folderActionsOf, folderNote, folderTitle, rootOnHost } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
  }
  let { item }: Props = $props();

  const workspace = getWorkspaceContext();
  let editProblems = $state<string[]>([]);
  let busyFolderKey = $state<string | null>(null);
  let outsideRoot = $state<{ serverId: string; scan: ProjectFolderScan; root: string } | null>(null);
  let isMoving = $state(false);
  const progress = $derived(projectsStore.setUpProgressOf(item.id));
  const isSettingUp = $derived(progress?.isRunning ?? false);
  const problems = $derived([...editProblems, ...(progress?.problems ?? [])]);

  const hostIdHere = $derived(projectsStore.hostIdHere);
  const isMissing = $derived(isFolderMissing(item));
  const hereState = $derived(projectFoldersHere(item.folders, hostIdHere));
  const hostNameOf = (hostId: string) => projectsStore.hostNameOf(hostId);

  async function run(task: () => Promise<ProjectSaveResult | void>) {
    editProblems = [];
    projectsStore.clearSetUpProblems(item.id);
    try {
      const answer = await task();
      if (answer?.kind === "conflict") editProblems = [answer.text];
    } catch (error) {
      editProblems = [error instanceof Error ? error.message : "Solus could not change the folders."];
    }
  }

  function setUp() {
    editProblems = [];
    void projectsStore.setUp(item.id, item.sharedProject ? { sharedProjectId: item.id } : { projectId: item.saved?.id ?? item.id });
  }

  function canRemove(folder: ProjectFolder): boolean {
    return !item.folder && (item.canEdit || !folder.repository);
  }

  function remove(folder: ProjectFolder) {
    void run(() => projectsStore.removeFolder(item, folder));
  }

  async function change(folder: ProjectFolder, task: () => Promise<void>) {
    busyFolderKey = folder.key;
    try {
      await run(task);
    } finally {
      busyFolderKey = null;
    }
  }

  function startOn(serverId: string, path: string) {
    workspace.drafts.openSessionDraft({ freshTask: true, target: "leading", via: "click", serverId }, path);
    requestInputFocus();
  }

  function addFolder(serverId: string, scan: ProjectFolderScan) {
    if (scan.outsideSharedRoot) {
      outsideRoot = { serverId, scan, root: scan.outsideSharedRoot };
      return;
    }
    return run(() => projectsStore.addFolder(item, serverId, scan));
  }

  async function moveAndAdd() {
    if (!outsideRoot) return;
    const { serverId, scan } = outsideRoot;
    isMoving = true;
    try {
      await run(async () => projectsStore.addFolder(item, serverId, await projectsStore.moveIntoSharedRoot(serverId, scan.path)));
      outsideRoot = null;
    } finally {
      isMoving = false;
    }
  }

  function addWhereItIs() {
    if (!outsideRoot) return;
    const { serverId, scan } = outsideRoot;
    outsideRoot = null;
    void run(() => projectsStore.addFolder(item, serverId, scan));
  }

  function addRepository(repository: ProjectRepository) {
    return run(() => projectsStore.addRepository(item, repository));
  }
</script>

{#snippet add()}
  <ProjectFolderAdd
    target={item.name}
    hostId={projectsStore.serverIdHere}
    existingRoots={() => item.roots}
    projectId={item.saved?.id ?? null}
    onAddFolder={addFolder}
    onAddRepository={addRepository}
    onProblem={(problem) => (editProblems = problem ? [problem] : [])}
  />
{/snippet}

<ProjectSection label="Folders" trailing={add}>
  {#each item.folders as folder (folder.key)}
    {@const here = rootOnHost(folder, hostIdHere)}
    {@const place = !isMissing && here && projectsStore.serverIdHere ? { serverId: projectsStore.serverIdHere, path: here.path } : null}
    {@const path = (here ?? folder.roots[0])?.path ?? null}
    {@const onRemove = canRemove(folder) ? () => remove(folder) : null}
    {@const actions = busyFolderKey || isMissing ? null : folderActionsOf(item, folder, hostIdHere, (hostId) => projectsStore.hostOf(hostId))}
    {@const start = actions?.startOn}
    {#snippet icon()}
      <ProjectTile
        mark={projectMark({ name: folder.name, badge: folder.repositoryKey ? undefined : { color: "gray" } })}
        folders={[tileFolderOf(folder, (hostId) => projectsStore.hostOf(hostId))]}
      />
    {/snippet}
    {#snippet menu()}
      <ProjectFolderMenu
        {place}
        {path}
        {onRemove}
        onKeep={actions?.canKeep ? () => void change(folder, () => projectsStore.keepFolder(item, folder)) : null}
        onPublish={actions?.canPublish ? () => void change(folder, () => projectsStore.publishFolder(item, folder)) : null}
        onMoveToGithub={actions?.canMoveToGithub ? () => void change(folder, () => projectsStore.publishFolder(item, folder)) : null}
        startOn={start ? { hostName: start.hostName, start: () => startOn(start.serverId, start.path) } : null}
      />
    {/snippet}
    <ProjectRow
      name={folder.name}
      note={busyFolderKey === folder.key ? "Saving…" : isMissing && path ? `Folder not found · ${abbreviateHome(path)}` : folder.repository && !here && isSettingUp ? "Cloning…" : folderNote(folder, hostIdHere, projectsStore.hostNameHere, hostNameOf)}
      isProblem={isMissing}
      title={folderTitle(folder, hostNameOf)}
      {icon}
      menu={path || onRemove || start ? menu : undefined}
    />
  {:else}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">No folders. Add a folder or a Git repository.</p>
  {/each}

  {#if outsideRoot}
    <div class="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2.5" role="group" aria-label="Folder outside the shared projects folder">
      <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">
        <span class="text-foreground">{abbreviateHome(outsideRoot.scan.path)}</span> is outside {abbreviateHome(outsideRoot.root)}. Teammates on {projectsStore.hostNameHere} cannot open it there.
      </p>
      <div class="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isMoving} onclick={addWhereItIs}>Add where it is</Button>
        <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isMoving} onclick={() => void moveAndAdd()}>
          {isMoving ? "Moving…" : `Move to ${abbreviateHome(outsideRoot.root)}`}
        </Button>
      </div>
    </div>
  {/if}

  {#if hereState && hereState.kind !== "ready"}
    <div class="flex min-h-9.5 min-w-0 items-center gap-2">
      <span class="min-w-0 flex-1 truncate text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">{projectHereText(hereState, projectsStore.hostNameHere)}</span>
      <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" title="Clone the missing repositories and run the setup script" disabled={isSettingUp || !projectsStore.serverIdHere} onclick={setUp}>
        {isSettingUp ? "Setting up…" : "Set up"}
      </Button>
    </div>
  {/if}

  {#if problems.length > 0}
    <div class="flex flex-col gap-1" role="alert">
      {#each problems as problem (problem)}
        <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] break-words text-destructive">{problem}</p>
      {/each}
    </div>
  {/if}
</ProjectSection>
