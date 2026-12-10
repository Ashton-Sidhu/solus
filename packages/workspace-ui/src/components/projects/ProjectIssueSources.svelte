<script lang="ts">
  import { untrack } from "svelte";
  import { ExternalLink as OpenIcon, X as RemoveIcon } from "@lucide/svelte";
  import { issueSourceKey, issueSourceProvider, type IssueSource } from "@solus/contracts/task-sources";
  import { localApi } from "@solus/client-core/local-api";
  import { getClientShellContext, getSettingsContext, getWorkspaceContext, issueSourcesStore } from "../../contexts";
  import type { ProjectItem } from "../../contexts/projects/project-items";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { SourceLogo } from "../ui/list-page";
  import TaskSourceAdd from "../tasks/sources/TaskSourceAdd.svelte";
  import { addToYourIssues, saveTaskSources } from "../tasks/sources/lib/save-task-sources.svelte";
  import { SOURCE_KIND_NAMES, SOURCE_KIND_SHORT_NAMES, sourceHealthNote, taskSourceLabel, withoutTaskSource } from "../tasks/sources/lib/task-source-setup";
  import ProjectRow from "./ProjectRow.svelte";
  import ProjectSection from "./ProjectSection.svelte";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";

  interface Props {
    item: ProjectItem;
    saves: ProjectSetupSaves;
  }
  let { item, saves }: Props = $props();

  const workspace = getWorkspaceContext();
  const settings = getSettingsContext();
  const shell = getClientShellContext();
  const sources = $derived(item.setup.taskSources);
  const yourKeys = $derived(new Set(settings.issueSources.map(issueSourceKey)));
  let problem = $state<string | null>(null);

  $effect(() => {
    untrack(() => void issueSourcesStore.load());
  });

  function openConnections() {
    const serverId = issueSourcesStore.host;
    if (serverId) shell.openResource({ kind: "connections", serverId });
  }

  async function add(source: IssueSource) {
    problem = await saves.addSource(source, settings);
  }

  async function remove(source: IssueSource) {
    const sourceKey = issueSourceKey(source);
    const label = taskSourceLabel(source);
    problem = await saves.save(({ taskSources }) => ({ taskSources: taskSources.filter((held) => issueSourceKey(held) !== sourceKey) }));
    if (problem || !yourKeys.has(sourceKey)) return;
    toasts.show({
      message: `${label} removed from the project`,
      action: { label: "Remove from your issues too", onAction: () => saveTaskSources(settings, withoutTaskSource({ issueSources: settings.issueSources }, sourceKey)) },
    });
  }

  function showIssues(source: IssueSource) {
    if (addToYourIssues(settings, source)) workspace.openTasks("click", issueSourceKey(source));
  }
</script>

{#snippet trailing()}
  <TaskSourceAdd look="icon" heldSources={sources} onAdd={(source) => void add(source)} />
{/snippet}

<ProjectSection label="Issue sources" trailing={item.canEdit ? trailing : undefined}>
  {#each sources as source (issueSourceKey(source))}
    {@const isYours = yourKeys.has(issueSourceKey(source))}
    {@const sourceState = isYours ? issueSourcesStore.sourceByKey.get(issueSourceKey(source)) : undefined}
    {@const failure = sourceState && sourceState.health !== "ok" ? sourceHealthNote(sourceState) : null}
    {@const needsConnection = sourceState?.health === "not_connected" || sourceState?.health === "reconnect"}
    {#snippet connect()}
      <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" aria-label="Connect {taskSourceLabel(source)}" title={failure?.message} onclick={openConnections}>Connect</Button>
    {/snippet}
    {#snippet icon()}<SourceLogo source={issueSourceProvider(source)} />{/snippet}
    {#snippet menu()}
      {#if source.kind === "github-repo"}
        <DropdownMenu.Item onSelect={() => void localApi.openExternal(`https://github.com/${source.owner}/${source.repo}/issues`)}>
          <OpenIcon size={16} aria-hidden="true" />
          Open on GitHub
        </DropdownMenu.Item>
      {/if}
      {#if item.canEdit}
        {#if source.kind === "github-repo"}<DropdownMenu.Separator />{/if}
        <DropdownMenu.Item onSelect={() => void remove(source)}>
          <RemoveIcon size={16} aria-hidden="true" />
          Remove from project
        </DropdownMenu.Item>
      {/if}
    {/snippet}
    <ProjectRow
      name={taskSourceLabel(source)}
      note={failure?.label ?? (isYours ? SOURCE_KIND_SHORT_NAMES[source.kind] : "Add to your issues")}
      isProblem={!!failure}
      action={needsConnection ? connect : undefined}
      title={failure ? `${taskSourceLabel(source)}: ${failure.message}` : `${isYours ? "Show the issues of" : "Add to your issues:"} ${SOURCE_KIND_NAMES[source.kind]} ${taskSourceLabel(source)}`}
      {icon}
      menu={item.canEdit || source.kind === "github-repo" ? menu : undefined}
      onOpen={() => showIssues(source)}
    />
  {/each}
  {#if problem}<p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-destructive" role="alert">{problem}</p>{/if}
</ProjectSection>
