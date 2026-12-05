<script lang="ts">
  import { FolderGit2 as RepositoryIcon, GitFork as WorktreeIcon } from "@lucide/svelte";
  import { getSessionEnvironmentStore, getWorkspaceContext, groupKeyFor } from "../../contexts";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import MenuRow from "./MenuRow.svelte";
  import {
    gitRepositoryReading,
    gitRepositoryRowLabel,
    type GitRepositoryFold,
    type GitRepositoryRow,
  } from "./lib/git-repositories";
  import { useGitRepositoryReads } from "./lib/git-repository-reads.svelte";

  interface Props {
    sourceId: string;
    active: boolean;
    fold: GitRepositoryFold;
    chosenKey: string | null;
    onChoose: (row: GitRepositoryRow) => void;
    onToggleFold: () => void;
  }
  let { sourceId, active, fold, chosenKey, onChoose, onToggleFold }: Props = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();
  const serverId = $derived(session.serverIdFor(sourceId));

  useGitRepositoryReads({
    get active() { return active; },
    get serverId() { return serverId; },
    get pathsKey() { return fold.visible.map((row) => row.path).join("\n"); },
    environment: environmentStore,
  });
</script>

<div class="flex flex-col gap-px" role="group" aria-label="Repositories">
  {#each fold.visible as row (row.key)}
    {@const reading = gitRepositoryReading(row, environmentStore.statusFor(serverId, row.path))}
    {@const isChosen = row.key === chosenKey}
    {#snippet repositoryFavicon()}
      <ProjectFavicon projectKey={groupKeyFor(serverId, row.repositoryPath)} class="size-4" />
    {/snippet}
    <MenuRow
      item={{
        key: row.key,
        label: row.name,
        icon: row.isIsolated ? WorktreeIcon : RepositoryIcon,
        phase: "idle",
        diffStat: reading.diffStat,
        badge: reading.badge,
        tooltip: reading.tooltip,
      }}
      ariaLabel={chosenKey === null ? `${row.name}: open its files` : gitRepositoryRowLabel(row, isChosen)}
      current={isChosen}
      iconSnippet={repositoryFavicon}
      onActivate={() => onChoose(row)}
    />
  {/each}
  {#if fold.toggleLabel}
    <div class="flex items-center px-1.5 pt-0.5 text-chrome-dense text-(--solus-text-tertiary)">
      <button
        type="button"
        class="cursor-pointer rounded py-1 hover:text-(--solus-text-primary) focus-visible:outline-2"
        aria-expanded={fold.isExpanded}
        onclick={onToggleFold}
      >{fold.toggleLabel}</button>
    </div>
  {/if}
  <div class="mx-2 mt-1.5 mb-1 h-px bg-[color-mix(in_srgb,var(--solus-container-border)_55%,transparent)]" aria-hidden="true"></div>
</div>
