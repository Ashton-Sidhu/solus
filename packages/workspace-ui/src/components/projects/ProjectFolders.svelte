<script lang="ts">
  import { onMount } from "svelte";
  import { X as RemoveIcon } from "@lucide/svelte";
  import type { CodebaseFolderScan, CodebaseRoot } from "@solus/contracts/codebases";
  import { projectHereText, type ProjectRepository } from "@solus/contracts/shared-projects";
  import { codebasesStore } from "../../contexts";
  import { folderLines, hereStateOf, projectListStore, type FolderLine, type ProjectItem, type ProjectSaveResult } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import ProjectFolderAdd from "./ProjectFolderAdd.svelte";
  import ProjectFolderLine from "./ProjectFolderLine.svelte";
  import { folderDetail, folderLinePlace, folderPath, setUpProblems } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
  }
  let { item }: Props = $props();

  let isSettingUp = $state(false);
  let problems = $state<string[]>([]);

  const codebase = $derived(item.codebase ? codebasesStore.codebaseOf(item.codebase.id) ?? item.codebase : null);
  const roots = $derived(codebase?.roots ?? item.roots);
  const installationIdHere = $derived(projectListStore.installationIdHere);
  const repositoryKeyOfRoot = (root: CodebaseRoot) => (codebase ? projectListStore.repositoryKeyOfRoot(codebase.id, root) : root.repositoryKey ?? null);
  const lines = $derived(
    folderLines(item.repositories, roots, installationIdHere, (installationId) => codebasesStore.hostOf(installationId)?.label ?? null, repositoryKeyOfRoot),
  );
  const hereState = $derived(hereStateOf(item.repositories, roots, installationIdHere));
  const needsSetUp = $derived(!!hereState && hereState.kind !== "ready");

  let watchedCodebaseId: string | null = null;
  let stopWatchingMembers: (() => void) | null = null;

  function watchMembers(codebaseId: string) {
    if (codebaseId === watchedCodebaseId) return;
    stopWatchingMembers?.();
    watchedCodebaseId = codebaseId;
    stopWatchingMembers = codebasesStore.watchMembers(codebaseId);
  }

  onMount(() => {
    if (codebase) watchMembers(codebase.id);
    return () => stopWatchingMembers?.();
  });

  async function run(task: () => Promise<ProjectSaveResult | void>) {
    problems = [];
    try {
      const answer = await task();
      if (answer?.kind === "conflict") problems = [answer.text];
    } catch (error) {
      problems = [error instanceof Error ? error.message : "Solus could not change the folders."];
    }
  }

  async function setUp() {
    isSettingUp = true;
    problems = [];
    try {
      const result = await projectListStore.setUp(item.sharedProject ? { sharedProjectId: item.id } : { codebaseId: codebase?.id ?? item.id });
      watchMembers(result.codebaseId);
      problems = setUpProblems(result);
    } catch (error) {
      problems = [error instanceof Error ? error.message : `Solus could not set up the project on ${projectListStore.hostNameHere}.`];
    } finally {
      isSettingUp = false;
    }
  }

  function rootOfLine(line: FolderLine): CodebaseRoot | null {
    if (line.kind === "clone") return null;
    return roots.find((root) => root.path === line.path && (line.kind === "repository" ? root.installationId === installationIdHere : true)) ?? null;
  }

  function canRemove(line: FolderLine): boolean {
    if (item.folder) return false;
    if (line.kind === "folder") return true;
    return item.canEdit;
  }

  function remove(line: FolderLine) {
    void run(() => projectListStore.removeFolder(item, { repositoryKey: line.kind === "folder" ? null : line.repositoryKey, root: rootOfLine(line) }));
  }

  function addFolder(serverId: string, scan: CodebaseFolderScan) {
    return run(() => projectListStore.addFolder(item, serverId, scan));
  }

  function addRepository(repository: ProjectRepository) {
    return run(() => projectListStore.addRepository(item, repository));
  }
</script>

<section class="flex flex-col gap-3" aria-labelledby="project-folders-heading">
  <div class="flex items-center gap-3">
    <h2 id="project-folders-heading" class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] font-semibold text-foreground">Folders</h2>
    <span class="min-w-0 flex-1 truncate text-right text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">
      {#if hereState}{projectHereText(hereState, projectListStore.hostNameHere)}{/if}
    </span>
    {#if needsSetUp}
      <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isSettingUp || !projectListStore.hostId} onclick={() => void setUp()}>
        {isSettingUp ? "Setting up…" : "Set up"}
      </Button>
    {/if}
  </div>

  {#if lines.length === 0}
    <p class="m-0 px-2 text-workspace-chrome text-muted-foreground">This project has no folders. Add a folder, or paste a Git URL.</p>
  {:else}
    <div class="-mx-2 flex flex-col gap-0.5">
      {#each lines as line (line.key)}
        <ProjectFolderLine isRepository={line.kind !== "folder"} name={line.name} note={folderDetail(line, projectListStore.hostNameHere)} path={folderPath(line)} place={folderLinePlace(line, projectListStore.hostId)}>
          {#snippet trailing()}
            {#if line.kind === "clone"}
              <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isSettingUp || !projectListStore.hostId} onclick={() => void setUp()}>Clone</Button>
            {/if}
            {#if canRemove(line)}
              <Button
                variant="ghost"
                size="icon-sm"
                class="opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:size-11"
                aria-label="Remove {line.name} from the project"
                title="Remove from the project"
                onclick={() => remove(line)}
              >
                <RemoveIcon size={16} aria-hidden="true" />
              </Button>
            {/if}
          {/snippet}
        </ProjectFolderLine>
      {/each}
    </div>
  {/if}

  {#if problems.length > 0}
    <div class="flex flex-col gap-1 px-2" role="alert">
      {#each problems as problem (problem)}
        <p class="m-0 text-chrome-dense text-destructive">{problem}</p>
      {/each}
    </div>
  {/if}

  <ProjectFolderAdd hostId={projectListStore.hostId} existingRoots={() => roots} codebaseId={codebase?.id ?? null} onAddFolder={addFolder} onAddRepository={addRepository} />
</section>
