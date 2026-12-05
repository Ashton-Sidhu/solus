<script lang="ts">
  import { defaultShareChoice, projectListStore, type ProjectItem, type ShareChoice } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import ProjectDialog from "./ProjectDialog.svelte";
  import ProjectShareChoice from "./ProjectShareChoice.svelte";

  interface Props {
    item: ProjectItem;
    onClose: () => void;
    onShared: (projectId: string) => void;
  }
  let { item, onClose, onShared }: Props = $props();

  const initial = defaultShareChoice(projectListStore.teams, true);
  let share = $state<ShareChoice>(initial.kind === "only-me" ? { kind: "everyone" } : initial);
  let isSharing = $state(false);
  let failure = $state<string | null>(null);
  const organizationName = $derived(projectListStore.organizationName);

  async function shareProject() {
    if (share.kind === "only-me" || isSharing) return;
    isSharing = true;
    failure = null;
    try {
      onShared(await projectListStore.share(item, share, (root) => (item.codebase ? projectListStore.repositoryKeyOfRoot(item.codebase.id, root) : null)));
    } catch (error) {
      failure = error instanceof Error ? error.message : "Solus could not share the project.";
    } finally {
      isSharing = false;
    }
  }
</script>

<ProjectDialog title="Share {item.name} to {organizationName}" {onClose}>
  <p class="m-0 text-pretty text-muted-foreground">Each folder with a Git remote becomes a repository that others can clone. A folder with no remote stays on {projectListStore.hostNameHere}, and only you see it.</p>
  <div class="-mx-2">
    <ProjectShareChoice choice={share} teams={projectListStore.teams} canShare {organizationName} onChange={(next) => (share = next)} />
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
