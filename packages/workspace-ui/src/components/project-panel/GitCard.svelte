<script lang="ts">
  import { getSessionEnvironmentStore, getWorkspaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { hasSessionStarted } from "../../lib/sessionUtils";
  import { conversationViewStates } from "../conversation/lib/conversation-view-state.svelte";
  import GitRepositories from "./GitRepositories.svelte";
  import GitSection from "./GitSection.svelte";
  import GitSetupSection from "./GitSetupSection.svelte";
  import {
    chosenGitRepository,
    foldGitRepositoryRows,
    gitFolderOf,
    gitRepositoryChoice,
    showsRepositoryRows,
    type GitCardView,
    type GitRepositoryRow,
  } from "./lib/git-repositories";
  import { isPanelItemShown } from "./lib/panel-items";

  interface Props {
    sourceId: string;
    active: boolean;
    hiddenItems: readonly string[];
    rows: readonly GitRepositoryRow[];
    card: GitCardView;
  }
  let { sourceId, active, hiddenItems, rows, card }: Props = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();

  const panelSession = $derived(session.sessionFor(sourceId));
  const isStarted = $derived(!!panelSession && hasSessionStarted(panelSession));
  const env = $derived(environmentStore.environmentFor(session.runFor(sourceId)));
  const hasRepositoryRows = $derived(showsRepositoryRows(rows));
  const gitSetupShown = $derived(isPanelItemShown(hiddenItems, "git.setup"));

  const view = $derived(isStarted ? conversationViewStates(session).forTab(sourceId) : null);
  const chosen = $derived(
    view && hasRepositoryRows && card.showsGitRows
      ? chosenGitRepository(rows, card.showsRepositories ? view.gitRepositoryPath : null)
      : null,
  );
  const folder = $derived(gitFolderOf(chosen));
  let draftRepositoriesExpanded = $state(false);
  const fold = $derived(foldGitRepositoryRows(rows, chosen?.key ?? null, view ? view.gitRepositoriesExpanded : draftRepositoriesExpanded));
  const hasGitSection = $derived(card.showsGitRows && (!!env.checkout || !!folder));

  function choose(row: GitRepositoryRow) {
    if (view && card.showsGitRows) view.gitRepositoryPath = gitRepositoryChoice(rows, row);
    else session.openFiles(sourceId, row.path);
    requestInputFocus({ tabId: sourceId });
  }

  function toggleFold() {
    if (view) view.gitRepositoriesExpanded = !view.gitRepositoriesExpanded;
    else draftRepositoriesExpanded = !draftRepositoriesExpanded;
    requestInputFocus({ tabId: sourceId });
  }
</script>

{#snippet repositories()}
  {#if card.showsRepositories}
    <GitRepositories {sourceId} {active} {fold} chosenKey={chosen?.key ?? null} onChoose={choose} onToggleFold={toggleFold} />
  {/if}
{/snippet}

{#if hasGitSection}
  {#key folder?.path ?? ""}
    <GitSection
      {sourceId}
      {active}
      {hiddenItems}
      {repositories}
      {folder}
      onOpenChanges={chosen ? () => session.showRepositoryDiff(sourceId, folder?.path ?? null) : undefined}
    />
  {/key}
{:else}
  {@render repositories()}
  {#if card.showsGitRows && gitSetupShown && !hasRepositoryRows}
    <GitSetupSection {sourceId} {active} />
  {/if}
{/if}
