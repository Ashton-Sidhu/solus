<script lang="ts">
  import { editorsLabel, usersLabel, type ShareChoice } from "../../contexts/projects/project-drafts";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import * as Select from "../ui/select";
  import ProjectSection from "./ProjectSection.svelte";
  import { shareChoiceKey, shareOptions } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
    onShare: (choice: ShareChoice) => void;
  }
  let { item, onShare }: Props = $props();

  let problem = $state<string | null>(null);
  const teamName = $derived(projectsStore.teamName(item.teamId));
  const organizationName = $derived(projectsStore.organizationName);
  const choice = $derived<ShareChoice>(
    item.visibility === "team" && item.teamId ? { kind: "team", teamId: item.teamId } : item.visibility === "organization" ? { kind: "everyone" } : { kind: "only-me" },
  );
  const users = $derived(item.isShared && !item.sharedProject ? "Solus cannot read this now" : usersLabel(item.visibility, teamName, organizationName));
  const options = $derived(shareOptions(projectsStore.teams, projectsStore.canShare, organizationName));
  const canChange = $derived(item.isShared ? !!item.sharedProject && item.canEdit : projectsStore.canShare);

  async function change(key: string) {
    const next = options.find((option) => option.key === key)?.choice;
    if (!next || key === shareChoiceKey(choice)) return;
    if (!item.isShared) return onShare(next);
    problem = null;
    try {
      const answer = await projectsStore.save(item, { share: next });
      if (answer.kind === "conflict") problem = answer.text;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not save the change.";
    }
  }
</script>

{#snippet value()}
  {#if canChange}
    <Select.Root type="single" bind:value={() => shareChoiceKey(choice), (key) => void change(key)}>
      <Select.Trigger size="sm" aria-label="Shared with" class="-mr-2 h-8 max-w-[70%] min-w-0 border-transparent px-2 text-workspace-chrome font-normal text-foreground shadow-none hover:bg-[var(--wash-1)] dark:bg-transparent pointer-coarse:h-11">
        <span class="truncate">{users}</span>
      </Select.Trigger>
      <Select.Content align="end">
        {#each options as option (option.key)}
          <Select.Item value={option.key} label={option.label} />
        {/each}
      </Select.Content>
    </Select.Root>
  {:else}
    <span class="min-w-0 truncate text-workspace-chrome text-foreground" title={users}>{users}</span>
  {/if}
{/snippet}

<ProjectSection label="Shared with" trailing={value}>
  {#if item.sharedProject}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-pretty text-muted-foreground">Can edit it: {editorsLabel(item.visibility, true, teamName)}</p>
  {/if}
  {#if problem}<p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-destructive" role="alert">{problem}</p>{/if}
</ProjectSection>
