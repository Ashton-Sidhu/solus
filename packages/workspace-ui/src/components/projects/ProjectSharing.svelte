<script lang="ts">
  import { editorsLabel, projectListStore, usersLabel, type ProjectItem, type ShareChoice } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import { RowCard } from "../ui/row-card";
  import * as Select from "../ui/select";
  import { shareChoiceKey, shareOptions } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
    onShare: () => void;
  }
  let { item, onShare }: Props = $props();

  let problem = $state<string | null>(null);
  const teamName = $derived(projectListStore.teamName(item.teamId));
  const organizationName = $derived(projectListStore.organizationName);
  const choice = $derived<ShareChoice>(
    item.visibility === "team" && item.teamId ? { kind: "team", teamId: item.teamId } : item.visibility === "organization" ? { kind: "everyone" } : { kind: "only-me" },
  );
  const options = $derived(shareOptions(projectListStore.teams, projectListStore.canShare, organizationName));
  const canChange = $derived(!!item.sharedProject && item.canEdit);

  async function changeShare(key: string) {
    const next = options.find((option) => option.key === key)?.choice;
    if (!next || key === shareChoiceKey(choice)) return;
    problem = null;
    try {
      const answer = await projectListStore.save(item, { share: next });
      if (answer.kind === "conflict") problem = answer.text;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not save the change.";
    }
  }
</script>

<section class="flex flex-col gap-3" aria-labelledby="project-sharing-heading">
  <h2 id="project-sharing-heading" class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] font-semibold text-foreground">Sharing</h2>
  <RowCard>
    <div class="flex min-h-14 min-w-0 items-center gap-4 px-4 py-2.5">
      <span class="min-w-0 flex-1 truncate text-workspace-chrome font-medium text-foreground">Who can use it</span>
      {#if canChange}
        <Select.Root type="single" value={shareChoiceKey(choice)} onValueChange={(key) => void changeShare(key)}>
          <Select.Trigger size="sm" aria-label="Who can use it" class="h-8 max-w-[60%] rounded-lg text-[length:calc(var(--text-workspace-chrome)-1px)] text-(--solus-text-secondary)">
            {usersLabel(item.visibility, teamName, organizationName)}
          </Select.Trigger>
          <Select.Content align="end">
            {#each options as option (option.key)}
              <Select.Item value={option.key} label={option.label} />
            {/each}
          </Select.Content>
        </Select.Root>
      {:else}
        <span class="min-w-0 truncate text-[length:calc(var(--text-workspace-chrome)-1px)] text-(--solus-text-secondary)">{usersLabel(item.visibility, teamName, organizationName)}</span>
        {#if !item.isShared && projectListStore.canShare}
          <Button variant="outline" size="sm" class="text-[length:calc(var(--text-workspace-chrome)-1px)] pointer-coarse:min-h-11" onclick={onShare}>Share to {organizationName}…</Button>
        {/if}
      {/if}
    </div>
    <div class="flex min-h-14 min-w-0 items-center gap-4 px-4 py-2.5">
      <span class="shrink-0 text-workspace-chrome font-medium text-foreground">Who can edit it</span>
      <span class="min-w-0 flex-1 truncate text-right text-[length:calc(var(--text-workspace-chrome)-1px)] text-(--solus-text-secondary)">{editorsLabel(item.visibility, !!item.sharedProject, teamName)}</span>
    </div>
  </RowCard>
  {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
  {#if !item.isShared && !projectListStore.canShare}
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">Sign in to share this project with your team.</p>
  {/if}
</section>
