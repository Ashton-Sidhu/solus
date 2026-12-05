<script lang="ts">
  import { groupKeyFor } from "../../../contexts";
  import ProjectFavicon from "../../ui/ProjectFavicon.svelte";
  import type { RepositoryChange } from "../../conversation/lib/change-repositories";
  import LineCounts from "./LineCounts.svelte";

  interface Props {
    repositories: readonly RepositoryChange[];
    serverId: string;
    onOpen?: (repositoryPath: string) => void;
  }
  let { repositories, serverId, onOpen }: Props = $props();
</script>

<div class="flex flex-col gap-px pb-1" role="group" aria-label="Changes by repository" data-testid="artifacts-change-repositories">
  {#each repositories as repository (repository.repositoryPath)}
    <button
      type="button"
      title={onOpen ? `Open the diff of ${repository.name}\n${repository.repositoryPath}` : repository.repositoryPath}
      disabled={!onOpen}
      class="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 overflow-hidden rounded-lg border-0 bg-transparent pr-2 pl-2 text-left text-workspace-chrome text-foreground transition-colors duration-(--duration-base) ease-(--ease-premium) hover:bg-[var(--wash-2)] focus-visible:outline-2 focus-visible:outline-(--solus-accent-border-medium) disabled:cursor-default disabled:hover:bg-transparent pointer-coarse:h-11"
      data-testid="artifacts-change-repository"
      onclick={() => onOpen?.(repository.repositoryPath)}
    >
      <span class="w-3 shrink-0"></span>
      <ProjectFavicon projectKey={groupKeyFor(serverId, repository.repositoryPath)} class="size-4" />
      <span class="min-w-0 shrink truncate">{repository.name}</span>
      <span class="shrink-0 text-xs tabular-nums text-muted-foreground opacity-70">
        {repository.filesChanged} file{repository.filesChanged === 1 ? "" : "s"}
      </span>
      <span class="flex-1"></span>
      <LineCounts columns additions={repository.additions} deletions={repository.deletions} />
    </button>
  {/each}
</div>
