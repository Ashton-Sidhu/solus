<script lang="ts">
  import { untrack } from "svelte";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import type { ShareChoice } from "../../contexts/projects/project-drafts";
  import { Button } from "../ui/button";
  import ProjectDialog from "./ProjectDialog.svelte";
  import ProjectShareChoice from "./ProjectShareChoice.svelte";

  interface Props {
    item: ProjectItem;
    choice: ShareChoice;
    onClose: () => void;
    onShared: (projectId: string) => void;
  }
  let { item, choice, onClose, onShared }: Props = $props();

  let share = $state<ShareChoice>(untrack(() => choice));
  let isSharing = $state(false);
  let failure = $state<string | null>(null);
  const organizationName = $derived(projectsStore.organizationName);

  async function shareProject() {
    if (share.kind === "only-me" || isSharing) return;
    isSharing = true;
    failure = null;
    try {
      onShared(await projectsStore.share(item, share));
    } catch (error) {
      failure = error instanceof Error ? error.message : "Solus could not share the project.";
    } finally {
      isSharing = false;
    }
  }
</script>

<ProjectDialog title="Share {item.name} to {organizationName}" {onClose}>
  <p class="m-0 text-pretty text-muted-foreground">Each folder with a Git remote becomes a repository that others can clone. A folder with no remote stays on {projectsStore.hostNameHere}, and only you see it.</p>
  <div class="-mx-2">
    <ProjectShareChoice choice={share} teams={projectsStore.teams} canShare {organizationName} onChange={(next) => (share = next)} />
  </div>
  {#snippet footer()}
    <div class="flex flex-col gap-3">
      {#if failure}<p class="m-0 text-chrome-dense text-destructive" role="alert">{failure}</p>{/if}
      <div class="flex justify-end gap-2">
        <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={onClose}>Cancel</Button>
        <Button size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isSharing || share.kind === "only-me"} onclick={() => void shareProject()}>
          {isSharing ? "Sharing…" : "Share"}
        </Button>
      </div>
    </div>
  {/snippet}
</ProjectDialog>
