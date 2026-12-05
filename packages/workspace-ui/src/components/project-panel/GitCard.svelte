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
    type GitRepositoryRow,
  } from "./lib/git-repositories";
  import { isPanelItemShown } from "./lib/panel-items";

  interface Props {
    sourceId: string;
    active: boolean;
    hiddenItems: readonly string[];
    rows: readonly GitRepositoryRow[];
  }
  let { sourceId, active, hiddenItems, rows }: Props = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();

  const panelSession = $derived(session.sessionFor(sourceId));
  const isStarted = $derived(!!panelSession && hasSessionStarted(panelSession));
  const env = $derived(environmentStore.environmentFor(session.runFor(sourceId)));
  const showsRows = $derived(showsRepositoryRows(rows));
  const gitSetupShown = $derived(isPanelItemShown(hiddenItems, "git.setup"));

  const view = $derived(isStarted ? conversationViewStates(session).forTab(sourceId) : null);
  const chosen = $derived(view && showsRows ? chosenGitRepository(rows, view.gitRepositoryPath) : null);
  const folder = $derived(gitFolderOf(chosen));
  let draftRepositoriesExpanded = $state(false);
  const fold = $derived(foldGitRepositoryRows(rows, chosen?.key ?? null, view ? view.gitRepositoriesExpanded : draftRepositoriesExpanded));
  const hasGitSection = $derived(!!env.checkout || !!folder);

  function choose(row: GitRepositoryRow) {
    if (view) view.gitRepositoryPath = gitRepositoryChoice(rows, row);
    else session.openFiles(sourceId, row.path);
    requestInputFocus({ tabId: sourceId });
  }

  function toggleFold() {
    if (view) view.gitRepositoriesExpanded = !view.gitRepositoriesExpanded;
    else draftRepositoriesExpanded = !draftRepositoriesExpanded;
    requestInputFocus({ tabId: sourceId });
  }
</script>

{#if showsRows}
  <GitRepositories {sourceId} {active} {fold} chosenKey={chosen?.key ?? null} onChoose={choose} onToggleFold={toggleFold} />
{/if}
{#if hasGitSection}
  {#key folder?.path ?? ""}
    <GitSection
      {sourceId}
      {active}
      {hiddenItems}
      {folder}
      onOpenChanges={showsRows ? () => session.showRepositoryDiff(sourceId, folder?.path ?? null) : undefined}
    />
    {#if gitSetupShown}
      <GitSetupSection {sourceId} {active} {folder} />
    {/if}
  {/key}
{:else if gitSetupShown && !showsRows}
  <GitSetupSection {sourceId} {active} />
{/if}
