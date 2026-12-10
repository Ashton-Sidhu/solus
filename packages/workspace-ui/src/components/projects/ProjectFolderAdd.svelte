<script lang="ts">
  import { LoaderCircle as BusyIcon, Plus as PlusIcon } from "@lucide/svelte";
  import type { ProjectFolderScan, ProjectRoot } from "@solus/contracts/projects";
  import type { ProjectRepository } from "@solus/contracts/shared-projects";
  import { RootPickerState } from "../projects/lib/root-picker.svelte";
  import { requestOpenProject } from "../servers/lib/open-project-flow";
  import { Button } from "../ui/button";

  interface Props {
    target: string;
    hostId: string | null;
    existingRoots: () => readonly ProjectRoot[];
    projectId?: string | null;
    onAddFolder: (serverId: string, scan: ProjectFolderScan) => Promise<void> | void;
    onAddRepository: (repository: ProjectRepository) => Promise<void> | void;
    onProblem: (problem: string | null) => void;
  }
  let { target, hostId, existingRoots, projectId = null, onAddFolder, onAddRepository, onProblem }: Props = $props();

  const picker = new RootPickerState(() => existingRoots(), () => projectId);
  let addButton = $state<HTMLElement | null>(null);

  function chooseFolder() {
    onProblem(null);
    picker.clear();
    requestOpenProject({
      serverId: hostId ?? picker.host?.serverId,
      folder: {
        target,
        onFolder: (path, serverId) => void addFolder(path, serverId),
        onRepository: picker.host ? undefined : (repository) => void addRepository(repository),
        onDismissed: () => addButton?.focus(),
      },
    });
  }

  async function addFolder(path: string, serverId: string) {
    picker.chooseHost(serverId);
    if (picker.host?.serverId !== serverId) {
      onProblem("Solus cannot read this machine now. Try again when it is connected.");
      addButton?.focus();
      return;
    }
    await picker.scanFolder(path);
    const scan = picker.scan;
    if (!scan || picker.problemText) {
      onProblem(picker.problemText);
      addButton?.focus();
      return;
    }
    await onAddFolder(serverId, scan);
    picker.clear();
    addButton?.focus();
  }

  async function addRepository(repository: ProjectRepository) {
    await onAddRepository(repository);
    addButton?.focus();
  }
</script>

<Button
  bind:ref={addButton}
  variant="ghost"
  size="icon-sm"
  class="-mr-2 text-muted-foreground hover:text-foreground pointer-coarse:tap-area"
  aria-label="Add a folder"
  title="Add a folder from disk, GitHub, or a Git URL"
  aria-busy={picker.isScanning}
  onclick={chooseFolder}
>
  {#if picker.isScanning}
    <BusyIcon size={16} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
  {:else}
    <PlusIcon size={16} aria-hidden="true" />
  {/if}
</Button>
