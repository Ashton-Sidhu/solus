<script lang="ts">
  import {
    editorsSentence,
    projectListStore,
    usersSentence,
    type ProjectItem,
    type ShareChoice,
  } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import ProjectShareChoice from "./ProjectShareChoice.svelte";

  interface Props {
    item: ProjectItem;
    onShare: () => void;
  }
  let { item, onShare }: Props = $props();

  let isChanging = $state(false);
  let problem = $state<string | null>(null);
  const teamName = $derived(projectListStore.teamName(item.teamId));
  const organizationName = $derived(projectListStore.organizationName);
  const choice = $derived<ShareChoice>(
    item.visibility === "team" && item.teamId ? { kind: "team", teamId: item.teamId } : item.visibility === "organization" ? { kind: "everyone" } : { kind: "only-me" },
  );

  async function save(change: { share: ShareChoice }) {
    problem = null;
    try {
      const answer = await projectListStore.save(item, change);
      if (answer.kind === "conflict") problem = answer.text;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not save the change.";
    }
  }

  function changeShare(next: ShareChoice) {
    isChanging = false;
    void save({ share: next });
  }
</script>

<section class="flex flex-col gap-1" aria-labelledby="project-sharing-heading">
  <h2 id="project-sharing-heading" class="m-0 flex min-h-8 items-center text-workspace-chrome font-semibold text-foreground">Sharing</h2>
  <div class="flex flex-col gap-3">
    <div class="flex min-w-0 items-start gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-workspace-chrome text-foreground">{usersSentence(item.visibility, teamName, organizationName)}</span>
        <span class="text-chrome-dense text-muted-foreground">{editorsSentence(item.visibility, !!item.sharedProject, teamName)}</span>
      </div>
      {#if item.sharedProject && item.canEdit && !isChanging}
        <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={() => (isChanging = true)}>Change</Button>
      {:else if !item.isShared && projectListStore.canShare}
        <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={onShare}>Share to {organizationName}…</Button>
      {/if}
    </div>
    {#if isChanging}
      <ProjectShareChoice {choice} teams={projectListStore.teams} canShare={projectListStore.canShare} {organizationName} onChange={changeShare} />
    {/if}
    {#if !item.isShared && !projectListStore.canShare}
      <p class="m-0 text-chrome-dense text-muted-foreground">Sign in to share this project with your team.</p>
    {/if}
    {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
  </div>
</section>
