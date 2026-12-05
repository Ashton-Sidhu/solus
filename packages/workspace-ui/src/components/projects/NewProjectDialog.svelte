<script lang="ts">
  import { X as RemoveIcon } from "@lucide/svelte";
  import { codebaseMark, type CodebaseBadge as BadgeValue } from "@solus/contracts/codebase-badge";
  import type { CodebaseFolderScan } from "@solus/contracts/codebases";
  import type { ProjectRepository } from "@solus/contracts/shared-projects";
  import { codebasesStore } from "../../contexts";
  import { defaultShareChoice, projectListStore, scannedRoot, type ShareChoice } from "../../contexts/project-list";
  import CodebaseBadge from "../codebases/CodebaseBadge.svelte";
  import CodebaseBadgeEditor from "../codebases/CodebaseBadgeEditor.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import ProjectDialog from "./ProjectDialog.svelte";
  import ProjectFolderAdd from "./ProjectFolderAdd.svelte";
  import ProjectFolderLine from "./ProjectFolderLine.svelte";
  import ProjectShareChoice from "./ProjectShareChoice.svelte";
  import {
    draftFolderNote,
    draftFolderPlace,
    draftFolderOfRepository,
    draftFolderOfRoot,
    newProjectDraft,
    newProjectProblem,
    withDraftFolder,
    type DraftFolder,
  } from "./lib/project-view";

  interface Props {
    onClose: () => void;
    onCreated: (projectId: string) => void;
  }
  let { onClose, onCreated }: Props = $props();

  let name = $state("");
  let description = $state("");
  let badge = $state<BadgeValue | undefined>(undefined);
  let folders = $state<DraftFolder[]>([]);
  let share = $state<ShareChoice>(defaultShareChoice(projectListStore.teams, projectListStore.canShare));
  let isCreating = $state(false);
  let failure = $state<string | null>(null);
  let hasTriedCreate = $state(false);

  const mark = $derived(codebaseMark({ name: name.trim() || "Project", badge }));
  const problem = $derived(newProjectProblem(name, folders));

  function addFolder(serverId: string, scan: CodebaseFolderScan) {
    const installationId = codebasesStore.hosts.find((host) => host.serverId === serverId)?.installationId;
    if (!installationId) return;
    folders = withDraftFolder(folders, draftFolderOfRoot(scannedRoot(installationId, scan)));
    if (!name.trim() && folders.length === 1) name = folders[0]?.name ?? "";
  }

  function addRepository(repository: ProjectRepository) {
    folders = withDraftFolder(folders, draftFolderOfRepository(repository));
    if (!name.trim() && folders.length === 1) name = repository.name;
  }

  async function create() {
    hasTriedCreate = true;
    if (problem || isCreating) return;
    isCreating = true;
    failure = null;
    try {
      const projectId = await projectListStore.create(newProjectDraft({ name, description, badge: $state.snapshot(badge), folders: $state.snapshot(folders), share }));
      onCreated(projectId);
    } catch (error) {
      failure = error instanceof Error ? error.message : "Solus could not make the project.";
    } finally {
      isCreating = false;
    }
  }
</script>

<ProjectDialog title="New project" wide {onClose}>
  <div class="flex items-start gap-3">
    <span class="mt-0.5 inline-flex size-9 shrink-0"><CodebaseBadge {mark} /></span>
    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <Input bind:value={name} autofocus class="h-9 text-workspace-chrome" placeholder="Project name" aria-label="Project name" maxlength={200} submitOn="enter" onSubmit={() => void create()} />
      <Input bind:value={description} class="h-8 text-workspace-chrome" placeholder="Description (optional)" aria-label="Description" maxlength={2000} />
    </div>
  </div>

  <CodebaseBadgeEditor name={name.trim() || "Project"} {badge} onChange={(next) => (badge = next)} />

  <div class="flex flex-col gap-1">
    <h3 class="m-0 text-workspace-chrome font-semibold">Folders</h3>
    {#if folders.length > 0}
      <div class="-mx-2 flex flex-col">
        {#each folders as folder, index (folder.key)}
          <ProjectFolderLine isRepository={folder.kind !== "folder"} name={folder.name} note={draftFolderNote(folder, share)} place={draftFolderPlace(folder, (installationId) => codebasesStore.hostOf(installationId)?.serverId ?? null)}>
            {#snippet trailing()}
              <Button
                variant="ghost"
                size="icon-sm"
                class="opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:size-11"
                aria-label="Remove {folder.name}"
                onclick={() => folders.splice(index, 1)}
              >
                <RemoveIcon size={16} aria-hidden="true" />
              </Button>
            {/snippet}
          </ProjectFolderLine>
        {/each}
      </div>
    {/if}
    <ProjectFolderAdd
      hostId={projectListStore.hostId}
      existingRoots={() => folders.flatMap((folder) => (folder.kind === "clone" ? [] : [folder.root]))}
      onAddFolder={addFolder}
      onAddRepository={addRepository}
    />
  </div>

  {#if projectListStore.canShare}
  <div class="flex flex-col gap-1">
    <h3 class="m-0 text-workspace-chrome font-semibold">Share with</h3>
    <div class="-mx-2">
      <ProjectShareChoice
        choice={share}
        teams={projectListStore.teams}
        canShare={projectListStore.canShare}
        organizationName={projectListStore.organizationName}
        onChange={(next) => (share = next)}
      />
    </div>
  </div>
  {/if}

  {#snippet footer()}
    <div class="flex flex-col gap-3">
      {#if failure}
        <p class="m-0 text-chrome-dense text-destructive" role="alert">{failure}</p>
      {:else if hasTriedCreate && problem}
        <p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>
      {/if}
      <div class="flex items-center gap-3">
        <p class="m-0 min-w-0 flex-1 text-chrome-dense text-muted-foreground">Add the shared setup after the project exists.</p>
        <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={onClose}>Cancel</Button>
        <Button size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isCreating} onclick={() => void create()}>
          {isCreating ? "Creating…" : "Create project"}
        </Button>
      </div>
    </div>
  {/snippet}
</ProjectDialog>
