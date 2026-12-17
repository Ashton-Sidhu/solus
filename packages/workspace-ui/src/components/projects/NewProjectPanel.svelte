<script lang="ts">
  import type { Snippet } from "svelte";
  import { ArrowLeft, Folder, Folders, Pencil, Search as SearchIcon, X as RemoveIcon } from "@lucide/svelte";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import { abbreviateHome } from "../../lib/paths";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { formatComboText } from "../../lib/keybindings/match";
  import ProjectBadge from "../projects/ProjectBadge.svelte";
  import ProjectBadgeEditor from "../projects/ProjectBadgeEditor.svelte";
  import OpenProjectHome from "../servers/OpenProjectHome.svelte";
  import type { OpenProjectStore } from "../servers/open-project.store.svelte";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as Popover from "../ui/popover";
  import * as Select from "../ui/select";
  import type { NewProjectState } from "./lib/new-project.svelte";
  import { shareChoiceKey, shareOptions } from "./lib/project-view";

  interface Props {
    store: OpenProjectStore;
    project: NewProjectState;
    layerEl: HTMLElement | null;
    browseKey: string;
    hostChip: Snippet;
    inputEl?: HTMLInputElement | null;
    nameEl?: HTMLInputElement | null;
    menuOpen?: boolean;
    onChoose: () => void;
    onCreate: () => void;
  }
  let { store, project, layerEl, browseKey, hostChip, inputEl = $bindable(null), nameEl = $bindable(null), menuOpen = $bindable(false), onChoose, onCreate }: Props = $props();

  const createKey = formatComboText({ mod: true, code: "Enter" });
  let iconOpen = $state(false);
  let shareOpen = $state(false);

  const options = $derived(shareOptions(projectsStore.teams, projectsStore.canShare, projectsStore.organizationName));
  const shareKey = $derived(shareChoiceKey(project.share));
  const placeholder = $derived(project.folders.length > 0 ? "Add another" : "Choose folders, or paste a Git URL");

  $effect(() => projectsStore.watch());
  $effect(() => {
    menuOpen = iconOpen || shareOpen;
  });
  $effect(() => {
    if (project.folders.length > 0) inputEl?.scrollIntoView({ block: "nearest" });
  });

  function remove(key: string) {
    project.remove(key);
    inputEl?.focus();
  }

  function onFieldKeydown(event: KeyboardEvent) {
    if (event.key !== "Backspace" || store.homeQuery || event.repeat) return;
    event.preventDefault();
    project.removeLast();
  }

  function chooseShare(key: string) {
    const option = options.find((candidate) => candidate.key === key);
    if (option) project.share = option.choice;
  }
</script>

<header class="flex shrink-0 items-center gap-2 px-5 pt-4">
  {#if project.fromFolders}
    <Button variant="ghost" size="icon-sm" class="-ml-2 pointer-coarse:size-11" onclick={() => store.changeProjectSource()} aria-label="Back to new folder">
      <ArrowLeft size={16} />
    </Button>
  {/if}
  <h2 id="open-project-title" class="m-0 min-w-0 flex-1 text-base font-semibold">{project.fromFolders ? "Project from folders or Git" : "New project"}</h2>
  {@render hostChip()}
  <Button variant="ghost" size="icon-sm" class="-mr-2 text-muted-foreground pointer-coarse:size-11" onclick={() => store.back()} aria-label="Cancel">
    <RemoveIcon size={16} />
  </Button>
</header>

<div class="flex shrink-0 items-center gap-3 px-5 py-4">
  <Popover.Root bind:open={iconOpen}>
    <Popover.Trigger
      class="group relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) focus-visible:ring-offset-2 focus-visible:ring-offset-popover hover:bg-muted"
      aria-label="Change the project icon"
      title="Change the icon"
    >
      <ProjectBadge source={project.icon} />
      <span class="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground group-hover:text-foreground">
        <Pencil size={10} aria-hidden="true" />
      </span>
    </Popover.Trigger>
    <Popover.Content portalProps={{ to: layerEl ?? undefined }} side="bottom" align="start" sideOffset={8} class="w-auto rounded-xl p-3.5">
      <ProjectBadgeEditor name={project.name} badge={project.badge} onChange={(badge) => (project.badge = badge)} />
    </Popover.Content>
  </Popover.Root>
  <Input
    bind:ref={nameEl}
    value={project.typedName ?? project.suggestedName}
    oninput={(event) => { project.typedName = event.currentTarget.value; project.problem = null; }}
    onblur={() => { if (!project.typedName?.trim()) project.typedName = null; }}
    class="h-10 flex-1 px-3 text-workspace-chrome pointer-coarse:h-11"
    autocomplete="off"
    placeholder={project.suggestedName || "Project name"}
    aria-label="Project name"
    dictation={false}
    maxlength={200}
  />
</div>

{#if project.fromFolders}
  <div class="@container/new-project shrink-0 border-y border-border">
    <div class="flex min-h-14 items-start gap-x-3 pl-5 pr-3 @max-lg/new-project:flex-wrap">
      <SearchIcon size={16} class="mt-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div class="flex max-h-28 min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto py-3.5 @max-lg/new-project:order-last @max-lg/new-project:basis-full @max-lg/new-project:pt-0">
        {#each project.folders as folder (folder.key)}
          <span class="flex h-7 max-w-48 min-w-0 items-center gap-1 rounded-md bg-[var(--wash-2)] pl-2 pr-1 text-[0.8125rem] text-foreground pointer-coarse:h-11">
            <span class="truncate" title={folder.kind === "clone" ? folder.repository.repositoryKey : folder.root.path}>{folder.name}</span>
            <button
              type="button"
              class="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-muted-foreground hover:bg-[var(--wash-3)] hover:text-foreground pointer-coarse:size-11"
              aria-label="Remove {folder.name}"
              onmousedown={(event) => event.preventDefault()}
              onclick={() => remove(folder.key)}
            >
              <RemoveIcon size={12} aria-hidden="true" />
            </button>
          </span>
        {/each}
        <Input
          bind:ref={inputEl}
          bind:value={() => store.homeQuery, (query) => store.setHomeQuery(query)}
          bare
          class="h-7 w-auto max-w-full min-w-24 grow field-sizing-content text-workspace-chrome text-foreground pointer-coarse:h-11"
          {placeholder}
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          dictation={false}
          role="combobox"
          aria-label="Choose folders, or paste a Git URL"
          aria-autocomplete="list"
          aria-expanded={store.rows.length > 0}
          aria-controls="open-project-list"
          aria-activedescendant={store.selectedRow ? `open-project-option-${store.selectedIndex}` : undefined}
          onkeydown={onFieldKeydown}
        />
      </div>
      <div class="ml-auto flex h-14 shrink-0 items-center gap-1">
        <Button variant="ghost" class="gap-2 px-2 text-workspace-chrome font-normal text-muted-foreground pointer-coarse:h-11" disabled={!store.serverId} onclick={() => store.browseFolders()}>
          Browse…
          <span class="pointer-coarse:hidden">{browseKey}</span>
        </Button>
      </div>
    </div>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
    <OpenProjectHome {store} {project} onSubmit={onChoose} />
  </div>
{:else}
  <div class="min-h-0 overflow-y-auto px-5 pb-5">
    <div class="mb-1.5 text-[0.8125rem] font-medium">Location</div>
    <Button
      variant="outline"
      class="h-10 w-full justify-start gap-2 px-3 text-[0.8125rem] font-normal pointer-coarse:h-11"
      disabled={!store.serverId}
      onclick={() => store.browseFolders()}
      aria-label="Choose parent folder"
      title={store.projectDestination ?? undefined}
    >
      <Folder size={16} class="shrink-0 text-muted-foreground" />
      <span class="min-w-0 flex-1 text-left">
        {#if store.projectDestination}
          <MiddleTruncate value={abbreviateHome(store.projectDestination)} showTitle={false} />
        {:else}
          Default projects folder
        {/if}
      </span>
      <span class="shrink-0 text-muted-foreground">Browse… <span class="ml-1 pointer-coarse:hidden">{browseKey}</span></span>
    </Button>
    <p class="mt-2 mb-0 text-xs text-muted-foreground">Solus will create a new folder and initialize Git.{project.share.kind !== "only-me" ? " Only you will see this folder." : ""}</p>
  </div>
{/if}

{#if project.problem}
  <p class="m-0 max-h-20 shrink-0 overflow-y-auto px-5 pb-3 text-[0.8125rem] break-words text-(--solus-status-error)" role="alert">{project.problem}</p>
{/if}
<footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-[var(--wash-1)] px-5 py-3">
  {#if project.fromFolders}
    <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground" role="status" title={project.note}>{project.note}</span>
  {:else}
    <Button variant="ghost" class="-ml-2 gap-2 px-2 text-[0.8125rem] font-normal text-muted-foreground pointer-coarse:h-11" onclick={() => store.changeProjectSource()}>
      <Folders size={16} />
      Use existing folders or Git…
    </Button>
  {/if}
  <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
    {#if projectsStore.canShare}
      <Select.Root type="single" bind:open={shareOpen} value={shareKey} onValueChange={chooseShare}>
        <Select.Trigger size="sm" aria-label="Share with" class="h-8 max-w-44 border-transparent text-[0.8125rem] font-medium hover:bg-[var(--wash-2)] dark:bg-transparent pointer-coarse:h-11">
          <span class="truncate">{options.find((option) => option.key === shareKey)?.label ?? "Only you"}</span>
        </Select.Trigger>
        <Select.Content portalProps={{ to: layerEl ?? undefined }} side="top" align="end">
          {#each options as option (option.key)}
            <Select.Item value={option.key} label={option.label} />
          {/each}
        </Select.Content>
      </Select.Root>
    {/if}
    <Button class="gap-2 px-3.5 text-[0.8125rem] pointer-coarse:h-11" disabled={!store.serverId || !project.canCreate} onclick={onCreate}>
      {project.isCreating ? "Creating…" : "Create project"}
      <span class="font-normal opacity-80 pointer-coarse:hidden">{createKey}</span>
    </Button>
  </div>
</footer>
