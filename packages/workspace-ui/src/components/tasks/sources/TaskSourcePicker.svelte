<script lang="ts">
  import { Plus as PlusIcon, RefreshCw as RefreshIcon } from "@lucide/svelte";
  import { untrack } from "svelte";
  import { issueSourceKey, issueSourceProvider, type IssueSource } from "@solus/contracts/task-sources";
  import { getSettingsContext, getSurfaceContext, taskHostId, issueSourcesStore } from "../../../contexts";
  import ContentSkeleton from "../../ui/ContentSkeleton.svelte";
  import * as Command from "../../ui/command";
  import { MenuSearch } from "../../ui/menu";
  import { SourceLogo } from "../../ui/list-page";
  import {
    SOURCE_PROVIDER_NAMES,
    manualSourceChoice,
    manualSourceKey,
    matchingChoices,
    sourceChoiceGroups,
    sourceConnectionNotes,
    withTaskSource,
    type SourceChoice,
    type SourceConnectionNote,
  } from "./lib/task-source-setup";
  import { saveTaskSources } from "./lib/save-task-sources.svelte";
  import { MenuLinearKey } from "./lib/menu-linear-key.svelte";

  interface Props {
    active: boolean;
    onChanged?: () => void;
    onLeave?: () => void;
    onConnect?: (provider: SourceConnectionNote["provider"]) => void;
    provider?: SourceProvider | null;
    heldSources?: IssueSource[];
    onAdd?: (source: IssueSource) => void;
  }
  let { active, onChanged, onLeave, onConnect, provider = null, heldSources, onAdd }: Props = $props();

  type SourceProvider = ReturnType<typeof issueSourceProvider>;
  const isProviderShown = (shown: SourceProvider) => provider === null || provider === shown;

  const settings = getSettingsContext();
  const session = getSurfaceContext();

  let query = $state("");

  const config = $derived({ issueSources: heldSources ?? settings.issueSources });
  const configured = $derived(config.issueSources);
  const options = $derived(issueSourcesStore.options);
  const optionsError = $derived(issueSourcesStore.optionsError);
  const groups = $derived(options ? sourceChoiceGroups(options, configured) : []);
  const typedChoice = $derived(isProviderShown("github") ? manualSourceChoice(query, configured, groups) : null);
  const searchHint = $derived(
    provider === "jira" ? "Search Jira projects and boards"
      : provider === "linear" ? "Search Linear teams"
      : "Search, or paste a GitHub URL",
  );
  const offered = $derived(
    groups
      .flatMap((group) => matchingChoices(group, query))
      .filter((choice) => choice.sourceKey !== typedChoice?.sourceKey && isProviderShown(issueSourceProvider(choice.source))),
  );
  const linearKey = $derived.by(() => {
    const serverId = active ? taskHostId() : null;
    return serverId ? new MenuLinearKey(serverId) : null;
  });
  const connectionNotes = $derived(
    options && !query.trim() ? sourceConnectionNotes(options).filter((note) => isProviderShown(note.provider)) : [],
  );
  const alreadyConfigured = $derived(
    !typedChoice && !!query.trim() && configured.some((source) => issueSourceKey(source) === manualSourceKey(query)),
  );

  $effect(() => {
    if (!active) return;
    untrack(() => void issueSourcesStore.loadOptions());
  });
  $effect(() => {
    const key = linearKey;
    if (!key) return;
    const stop = key.watch();
    untrack(() => void key.connection.load());
    return stop;
  });

  function openIntegrations() {
    onLeave?.();
    session.workspace?.showSettings("integrations");
  }

  function connectAction(shown: SourceConnectionNote["provider"]): (() => void) | null {
    if (onConnect && shown === "github" && session.workspace) return () => onConnect("github");
    if (onConnect && shown === "jira" && !options?.jira.connected) return () => onConnect("jira");
    if (onConnect && shown === "linear" && linearKey?.canSave) return () => onConnect("linear");
    return session.workspace ? openIntegrations : null;
  }

  function add(choice: SourceChoice) {
    query = "";
    if (onAdd) {
      if (withTaskSource(config, choice.source)) onAdd(choice.source);
      return;
    }
    if (saveTaskSources(settings, withTaskSource(config, choice.source))) onChanged?.();
  }
</script>

{#snippet choiceRow(choice: SourceChoice)}
  <Command.Item value={choice.sourceKey} onSelect={() => add(choice)}>
    <span class="flex w-[15px] shrink-0 items-center justify-center">
      <SourceLogo source={issueSourceProvider(choice.source)} />
    </span>
    <span class="min-w-0 flex-1 truncate">{choice.label}</span>
    {#if choice.detail}
      <span class="max-w-[45%] shrink-0 truncate text-xs text-(--solus-text-tertiary)">{choice.detail}</span>
    {/if}
    <PlusIcon size={12} class="shrink-0 text-(--solus-text-tertiary)" />
  </Command.Item>
{/snippet}

<div class="flex flex-col rounded-[inherit]">
  <Command.Root shouldFilter={false}>
    <MenuSearch bind:value={query} placeholder={searchHint} />
    <Command.List class="max-h-[280px] overflow-y-auto p-1.5">
      {#if typedChoice}
        {@render choiceRow(typedChoice)}
      {/if}
      {#if !options && optionsError}
        <p class="px-2.5 py-2 text-xs text-(--failure)" role="alert">
          Couldn't read what you can add: {optionsError}
        </p>
      {:else if !options}
        <ContentSkeleton label="Loading sources" />
      {:else}
        {#each offered as choice (choice.sourceKey)}
          {@render choiceRow(choice)}
        {/each}
        {#if !typedChoice && offered.length === 0}
          <p class="m-0 px-2.5 py-2 text-xs text-(--solus-text-tertiary)">
            {#if alreadyConfigured}
              You have that source already.
            {:else if query.trim()}
              Nothing matches. Type owner/repo, or paste the URL of a GitHub repository or Project.
            {:else if connectionNotes.length === 0}
              You have every source your connections offer. Paste a GitHub URL to add another.
            {/if}
          </p>
        {/if}
      {/if}
    </Command.List>
  </Command.Root>
  <div
    class="flex min-w-0 items-center gap-0.5 rounded-b-[inherit] border-t border-(--solus-menu-hairline) bg-(--solus-menu-footer-bg) py-1 pr-1.5 pl-1.5 text-xs text-(--solus-text-tertiary)"
  >
    {#if connectionNotes.length > 0}
      <span class="shrink-0 px-1.5">Connect</span>
      {#each connectionNotes as note (note.provider)}
        {@const action = connectAction(note.provider)}
        <button
          type="button"
          title={note.text}
          aria-label={note.text}
          disabled={!action}
          class="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 font-medium text-(--solus-text-secondary) transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] disabled:cursor-default disabled:hover:bg-transparent pointer-coarse:h-9"
          onclick={() => action?.()}
        >
          <SourceLogo source={note.provider} />
          <span class="truncate">{SOURCE_PROVIDER_NAMES[note.provider]}</span>
        </button>
      {/each}
    {:else if session.workspace}
      <button
        type="button"
        class="h-7 min-w-0 cursor-pointer truncate rounded-md border-0 bg-transparent px-1.5 font-medium text-(--solus-text-secondary) transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:h-9"
        onclick={openIntegrations}
      >Manage connections</button>
    {/if}
    <button
      type="button"
      class="ml-auto flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-(--solus-text-tertiary) transition-colors duration-150 hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:size-9"
      aria-label="Refresh sources"
      title="Refresh sources"
      onclick={() => void issueSourcesStore.loadOptions()}
    >
      <RefreshIcon size={13} aria-hidden="true" />
    </button>
  </div>
</div>
