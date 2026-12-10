<script lang="ts">
  import type { ProjectTeam } from "@solus/contracts/shared-projects";
  import type { ShareChoice } from "../../contexts/projects/project-drafts";

  interface Props {
    choice: ShareChoice;
    teams: ProjectTeam[];
    canShare: boolean;
    organizationName: string;
    onChange: (choice: ShareChoice) => void;
    disabled?: boolean;
  }
  let { choice, teams, canShare, organizationName, onChange, disabled = false }: Props = $props();

  const memberTeams = $derived(teams.filter((team) => team.isMember));
  const options = $derived<{ key: string; label: string; choice: ShareChoice }[]>([
    { key: "only-me", label: "Only me", choice: { kind: "only-me" } },
    ...(canShare
      ? [
          ...memberTeams.map((team) => ({ key: `team:${team.id}`, label: team.name, choice: { kind: "team" as const, teamId: team.id } })),
          { key: "everyone", label: `Everyone at ${organizationName}`, choice: { kind: "everyone" as const } },
        ]
      : []),
  ]);
  const chosenKey = $derived(choice.kind === "team" ? `team:${choice.teamId}` : choice.kind);
</script>

<div class="flex flex-col" role="radiogroup" aria-label="Share with">
  {#each options as option (option.key)}
    <button
      type="button"
      role="radio"
      aria-checked={chosenKey === option.key}
      {disabled}
      class="group/choice flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-3 overflow-hidden rounded-lg border-0 bg-transparent px-2 py-1.5 text-left hover:bg-[var(--wash-1)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default"
      onclick={() => onChange(option.choice)}
    >
      <span class="flex size-4 shrink-0 items-center justify-center rounded-full border border-(--hairline-strong) group-aria-checked/choice:border-primary" aria-hidden="true">
        <span class="size-2 rounded-full bg-primary opacity-0 group-aria-checked/choice:opacity-100"></span>
      </span>
      <span class="min-w-0 flex-1 truncate text-workspace-chrome text-foreground">{option.label}</span>
    </button>
  {/each}
  {#if !canShare}
    <p class="m-0 px-2 pt-1 text-chrome-dense text-muted-foreground">Sign in to share a project with your team.</p>
  {/if}
</div>
