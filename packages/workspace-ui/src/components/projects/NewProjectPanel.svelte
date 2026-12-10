<script lang="ts">
  import type { Snippet } from "svelte";
  import { Search as SearchIcon, X as RemoveIcon } from "@lucide/svelte";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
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
    inputEl?: HTMLInputElement | HTMLTextAreaElement | null;
    menuOpen?: boolean;
    onChoose: () => void;
    onCreate: () => void;
  }
  let { store, project, layerEl, browseKey, hostChip, inputEl = $bindable(null), menuOpen = $bindable(false), onChoose, onCreate }: Props = $props();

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

<h2 id="open-project-title" class="sr-only">New project</h2>
<div class="@container/new-project shrink-0 border-b border-border">
  <div class="flex min-h-14 items-start gap-x-3 pl-5 pr-3 @max-lg/new-project:flex-wrap">
    <SearchIcon size={16} class="mt-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div class="flex max-h-28 min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto py-3.5 @max-lg/new-project:order-last @max-lg/new-project:basis-full @max-lg/new-project:pt-0">
      {#each project.folders as folder (folder.key)}
        <span class="flex h-7 max-w-48 min-w-0 items-center gap-1 rounded-md bg-[var(--wash-2)] pl-2 pr-1 text-[0.8125rem] text-foreground pointer-coarse:h-11">
          <span class="truncate" title={folder.kind === "clone" ? folder.repository.repositoryKey : folder.root.path}>{folder.name}</span>
          <button
            type="button"
            tabindex={-1}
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
      {@render hostChip()}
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

<footer class="flex min-h-[4.5rem] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-[var(--wash-1)] py-2 pl-5 pr-4">
  <Popover.Root bind:open={iconOpen}>
    <Popover.Trigger
      disabled={project.folders.length === 0}
      class="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) focus-visible:ring-offset-2 focus-visible:ring-offset-popover disabled:cursor-default"
      aria-label="Change the project icon"
      title={project.folders.length > 0 ? "Change the icon" : undefined}
    >
      {#if project.folders.length > 0}
        <ProjectBadge source={project.icon} />
      {:else}
        <span class="size-full rounded-[0.5625rem] border border-dashed border-(--hairline-strong)"></span>
      {/if}
    </Popover.Trigger>
    <Popover.Content portalProps={{ to: layerEl ?? undefined }} side="top" align="start" sideOffset={8} class="w-auto rounded-xl p-3.5">
      <ProjectBadgeEditor name={project.name} badge={project.badge} onChange={(badge) => (project.badge = badge)} />
    </Popover.Content>
  </Popover.Root>

  <div class="flex min-w-0 flex-1 basis-48 flex-col">
    <Input
      value={project.typedName ?? project.suggestedName}
      oninput={(event) => (project.typedName = event.currentTarget.value)}
      onblur={() => { if (!project.typedName?.trim()) project.typedName = null; }}
      bare
      disabled={project.folders.length === 0}
      class="h-6 w-full truncate rounded-md px-1.5 text-[0.9375rem] font-semibold text-foreground placeholder:text-muted-foreground hover:not-disabled:bg-[var(--wash-2)] focus-visible:bg-popover focus-visible:ring-1 focus-visible:ring-(--solus-accent) pointer-coarse:h-11"
      placeholder={project.suggestedName || "New project"}
      aria-label="Project name"
      data-new-project-name
      dictation={false}
      maxlength={200}
    />
    <p class="m-0 truncate px-1.5 text-xs {project.problem ? 'text-(--solus-status-error)' : 'text-muted-foreground'}" role={project.problem ? "alert" : "status"} title={project.problem ?? undefined}>
      {project.problem ?? project.note}
    </p>
  </div>

  <div class="ml-auto flex shrink-0 items-center gap-2">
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
    <Button class="gap-2 px-3.5 text-[0.8125rem] pointer-coarse:h-11" disabled={!project.canCreate} onclick={onCreate}>
      {project.isCreating ? "Creating…" : "Create project"}
      <span class="font-normal opacity-80 pointer-coarse:hidden">{createKey}</span>
    </Button>
  </div>
</footer>
