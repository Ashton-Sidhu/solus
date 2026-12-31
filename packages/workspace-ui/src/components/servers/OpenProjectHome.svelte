<script lang="ts">
  import Icon from "@iconify/svelte";
  import { Check as CheckIcon, CornerDownLeft as ReturnIcon, Folder as FolderIcon, FolderPlus as FolderPlusIcon, LoaderCircle as LoaderIcon } from "@lucide/svelte";
  import { repositoryFromUrl } from "../../contexts/projects/project-drafts";
  import { abbreviateHome } from "../../lib/paths";
  import { relativeTime } from "../../lib/relative-time";
  import type { NewProjectState } from "../projects/lib/new-project.svelte";
  import { Button } from "../ui/button";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import CloneRepositoryPreview from "./CloneRepositoryPreview.svelte";
  import type { HomeRow } from "./lib/open-project-home";
  import type { OpenProjectStore } from "./open-project.store.svelte";

  interface Props {
    store: OpenProjectStore;
    onSubmit: () => void;
    project?: NewProjectState | null;
  }

  let { store, onSubmit, project = null }: Props = $props();

  const query = $derived(store.homeQuery.trim());
  const isLoading = $derived(store.isReadingPath || (store.rows.length === 0 && (store.foldersLoading || store.reposLoading)));

  interface RowChoice {
    isChosen: boolean;
    isReading: boolean;
    holder: string | null;
  }

  const OPEN_ROW: RowChoice = { isChosen: false, isReading: false, holder: null };

  function choiceOf(row: HomeRow): RowChoice {
    const serverId = store.serverId;
    if (!project || !serverId || row.kind === "connect-github" || row.kind === "new-folder") return OPEN_ROW;
    const path = row.kind === "folder" ? row.folder.path : row.repository.folderPath;
    if (path) {
      const place = { serverId, path };
      const isChosen = project.hasFolder(place);
      return { isChosen, isReading: project.isReading(place), holder: isChosen ? null : project.holderOf(place) };
    }
    const repository = row.kind === "repository" ? repositoryFromUrl(row.repository.cloneUrl) : null;
    return repository ? { ...OPEN_ROW, isChosen: project.hasClone(repository.repositoryKey) } : OPEN_ROW;
  }

  $effect(() => {
    document.getElementById(`open-project-option-${store.selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  });

  function headingOf(row: HomeRow, index: number): string | null {
    const previous = store.rows[index - 1];
    if (row.kind === "new-folder") return null;
    if (row.kind === "folder") {
      if (previous?.kind === "folder" && previous.group === row.group) return null;
      if (row.group === "recent") return project ? `Recent on ${store.hostName}` : "Recent";
      return row.group === "match" ? `On ${store.hostName}` : `In ${abbreviateHome(store.projectsRoot)}`;
    }
    if (row.kind === "repository" && row.origin === "url") return null;
    return previous?.kind === "repository" && previous.origin === "github" ? null : "GitHub";
  }

  function choose(row: HomeRow, index: number) {
    store.select(index);
    if (project || row.kind !== "repository") onSubmit();
  }
</script>

<div id="open-project-list" role="listbox" aria-label="Folders and repositories" aria-multiselectable={project ? true : undefined} class="{project ? '' : 'max-h-[min(26rem,50dvh)] overflow-y-auto overscroll-contain'} p-2">
  {#each store.rows as row, index (row.key)}
    {@const selected = index === store.selectedIndex}
    {@const heading = headingOf(row, index)}
    {@const choice = choiceOf(row)}
    {#if heading}
      <div class="flex h-[1.875rem] items-center px-3 text-xs text-muted-foreground select-none {index === 0 ? '' : 'mt-1'}" role="presentation">{heading}</div>
    {/if}
    <button
      type="button"
      id="open-project-option-{index}"
      role="option"
      aria-selected={project ? choice.isChosen : selected}
      aria-disabled={choice.holder !== null}
      tabindex={-1}
      class="flex w-full items-center gap-3 overflow-hidden rounded-lg px-3 text-left text-[0.8125rem] {row.kind === 'repository' && row.origin === 'url' ? 'py-2' : 'h-9 pointer-coarse:h-11'}
        [transition:background-color_var(--duration-quick)_var(--ease-premium)] motion-reduce:transition-none
        {selected ? 'bg-[var(--wash-3)]' : 'hover:bg-[var(--wash-1)]'} {choice.holder ? 'text-muted-foreground' : ''}"
      onmousedown={(event) => event.preventDefault()}
      onclick={() => choose(row, index)}
      ondblclick={() => !project && row.kind === "repository" && onSubmit()}
    >
      {#if row.kind === "folder"}
        <FolderIcon size={16} class="shrink-0 {row.folder.isRepo ? 'fill-primary/20 text-primary' : 'fill-muted-foreground/15 text-muted-foreground'}" />
        <span class="min-w-0 flex-1 truncate">{row.folder.name}</span>
        {#if choice.holder}
          <span class="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">In {choice.holder}</span>
        {:else if row.group !== "projects-folder"}
          <MiddleTruncate value={abbreviateHome(row.folder.path)} showTitle={false} title={row.folder.path} class="max-w-[55%] shrink-0 text-xs text-muted-foreground" />
        {/if}
      {:else if row.kind === "repository"}
        {@const repository = row.repository}
        {#if row.origin === "url"}
          <CloneRepositoryPreview {store} {repository} compact />
        {:else}
          <Icon icon="simple-icons:github" width={16} class="shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate"><span class="text-muted-foreground">{repository.owner}/</span>{repository.name}</span>
        {/if}
        {#if row.origin !== "url" || choice.holder || choice.isChosen}
          <span class="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">
            {#if choice.holder}
              In {choice.holder}
            {:else if choice.isChosen && !repository.folderPath}
              Clones to {abbreviateHome(store.inProjectsRoot(repository.name))}
            {:else if repository.folderPath}
              {abbreviateHome(repository.folderPath)}
            {:else if repository.updatedAt}
              {relativeTime(Date.parse(repository.updatedAt))}
            {/if}
          </span>
        {/if}
      {:else if row.kind === "new-folder"}
        <FolderPlusIcon size={16} class="shrink-0 text-primary" />
        <span class="min-w-0 flex-1 truncate">New folder “{row.name}”</span>
        <span class="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">{abbreviateHome(store.inProjectsRoot(row.name))}</span>
      {:else}
        <Icon icon="simple-icons:github" width={16} class="shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate">Connect GitHub to see your repositories…</span>
      {/if}
      {#if project}
        <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {#if choice.isReading}
            <LoaderIcon size={14} class="animate-spin text-muted-foreground motion-reduce:animate-none" />
          {:else if choice.isChosen}
            <CheckIcon size={16} strokeWidth={2.5} class="text-primary" />
          {:else if selected && !choice.holder}
            <ReturnIcon size={14} class="text-muted-foreground" />
          {/if}
        </span>
      {/if}
    </button>
  {/each}

  {#if isLoading}
    <div class="flex h-9 items-center gap-3 px-3 text-xs text-muted-foreground" role="status">
      <LoaderIcon size={16} class="shrink-0 animate-spin motion-reduce:animate-none" />
      Reading {store.hostName}…
    </div>
  {:else if store.rows.length === 0}
    <div class="flex flex-col items-center gap-1 px-6 py-6 text-center">
      <div class="text-sm font-medium">{query ? `Nothing matches “${query}”` : `No folders on ${store.hostName} yet`}</div>
      <div class="text-pretty text-xs text-muted-foreground">Paste a Git URL, type owner/name for GitHub, or browse the folders.</div>
    </div>
  {/if}

  {#if store.reposError}
    <div class="mt-1 flex items-center gap-2 px-3 text-xs text-muted-foreground">
      <span class="min-w-0 flex-1 truncate" title={store.reposError}>Couldn’t read your GitHub repositories.</span>
      <Button variant="ghost" size="sm" class="shrink-0 text-xs" onclick={() => void store.loadRepos()}>Try again</Button>
    </div>
  {/if}
</div>
