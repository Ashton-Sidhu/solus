<script lang="ts">
  import { Folder as FolderIcon, FolderPlus as FolderPlusIcon, LoaderCircle as LoaderIcon } from "@lucide/svelte";
  import { slide } from "svelte/transition";
  import { safeProjectDirName } from "@solus/contracts/project-folder-name";
  import type { ServerItem } from "../../contexts";
  import Kbd from "../ui/Kbd.svelte";
  import { formatComboText } from "../../lib/keybindings/match";
  import RunOnPicker from "./RunOnPicker.svelte";
  import { folderLabel, newProjectPath } from "./lib/open-project-flow";
  import type { OpenProjectStore } from "./open-project.store.svelte";

  interface Props {
    store: OpenProjectStore;
    inputEl?: HTMLInputElement | HTMLTextAreaElement | null;
    canChangeHost: boolean;
    hostMenuOpen?: boolean;
    layerEl: HTMLElement | null;
    onSelectHost: (host: ServerItem) => void;
    onCreate: () => void;
    onChangeFolder: () => void;
    onBack: () => void;
  }

  let {
    store,
    inputEl = $bindable(null),
    canChangeHost,
    hostMenuOpen = $bindable(false),
    layerEl,
    onSelectHost,
    onCreate,
    onChangeFolder,
    onBack,
  }: Props = $props();

  const folderKey = formatComboText({ alt: true, code: "KeyF" });
  const hostKey = formatComboText({ alt: true, code: "KeyH" });

  const parent = $derived(store.newProjectParent ?? store.projectsRoot);
  const folderName = $derived(store.newProjectName.trim() ? safeProjectDirName(store.newProjectName) : "");
  const fullPath = $derived(newProjectPath(parent, store.newProjectName, store.platform) ?? parent);
  const hostLabel = $derived(store.hostLabel || "this machine");
</script>

<div class="flex h-14 items-center gap-3 px-4">
  <FolderPlusIcon size={18} class="shrink-0 text-muted-foreground" aria-hidden="true" />
  <input
    bind:this={inputEl}
    bind:value={store.newProjectName}
    class="h-full min-w-0 flex-1 bg-transparent text-base text-foreground caret-(--solus-accent) outline-none placeholder:text-muted-foreground/60"
    placeholder="My website"
    aria-label="Project name"
    aria-describedby="new-project-folder"
    spellcheck={false}
    autocomplete="off"
    disabled={store.creatingProject}
  />
  {#if store.creatingProject}
    <LoaderIcon size={15} class="shrink-0 animate-spin text-muted-foreground" aria-label="Creating" />
  {:else}
    <h2 id="open-project-title" class="shrink-0 text-xs font-normal text-muted-foreground">New project</h2>
  {/if}
</div>

<dl class="m-0 grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 border-t border-border px-4 py-2">
  <dt class="text-chrome-dense text-muted-foreground">Folder</dt>
  <dd class="m-0 -ml-2 min-w-0">
    <button
      type="button"
      class="group flex h-auto min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-workspace-chrome text-(--solus-text-tertiary) transition-[background-color,color,scale] duration-[var(--duration-quick)] ease-(--ease-premium) hover:bg-[color-mix(in_srgb,var(--solus-surface-hover)_60%,transparent)] hover:text-(--solus-text-secondary) active:scale-[0.96] focus-visible:bg-(--solus-surface-hover) focus-visible:outline-none disabled:pointer-events-none"
      title={fullPath}
      aria-label="Change folder"
      disabled={store.creatingProject}
      onclick={onChangeFolder}
    >
      <FolderIcon size={14} class="shrink-0 opacity-70 transition-opacity duration-[var(--duration-quick)] group-hover:opacity-100" aria-hidden="true" />
      <span id="new-project-folder" class="flex min-w-0 items-center gap-1">
        <span class="min-w-0 shrink truncate">{folderLabel(parent)}</span>
        <span class="shrink-0 opacity-60" aria-hidden="true">/</span>
        {#if folderName}
          <span class="min-w-0 truncate text-(--solus-text-primary)">{folderName}</span>
        {:else}
          <span class="shrink-0 opacity-60">new folder</span>
        {/if}
      </span>
    </button>
  </dd>
  <dt class="text-chrome-dense text-muted-foreground">Machine</dt>
  <dd class="m-0 -ml-2 min-w-0">
    {#if canChangeHost && !store.creatingProject}
      <RunOnPicker
        variant="project"
        requesterId="new-project"
        projectHostId={store.serverId}
        bind:open={hostMenuOpen}
        {layerEl}
        onSelectProjectHost={onSelectHost}
        onDismiss={() => inputEl?.focus()}
      />
    {:else}
      <span class="block truncate px-2 py-1 text-workspace-chrome text-(--solus-text-tertiary)">{hostLabel}</span>
    {/if}
  </dd>
</dl>

{#if store.createError}
  <p role="alert" class="m-0 px-4 pb-3 text-pretty text-xs text-(--solus-status-error)" transition:slide={{ duration: 160 }}>
    {store.createError}
  </p>
{/if}

<div class="flex items-center gap-1 border-t border-border bg-(--wash-1) px-2.5 py-1.5 text-xs pointer-coarse:flex-wrap pointer-coarse:gap-2 pointer-coarse:py-2.5">
  <button
    type="button"
    class="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:pointer-events-none disabled:opacity-50 pointer-coarse:order-last pointer-coarse:ml-auto pointer-coarse:h-10 pointer-coarse:bg-primary pointer-coarse:px-4 pointer-coarse:text-sm pointer-coarse:font-medium pointer-coarse:text-primary-foreground"
    disabled={!store.canCreate}
    onclick={onCreate}
  >
    <Kbd variant="hint" class="pointer-coarse:hidden">↵</Kbd>
    {store.creatingProject ? "Creating…" : "Create"}
  </button>
  <button
    type="button"
    class="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:pointer-events-none disabled:opacity-50 pointer-coarse:h-10 pointer-coarse:px-2.5 pointer-coarse:text-sm"
    disabled={store.creatingProject}
    onclick={onChangeFolder}
  >
    <Kbd variant="hint" class="pointer-coarse:hidden">{folderKey}</Kbd>
    Change folder
  </button>
  {#if canChangeHost}
    <button
      type="button"
      class="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:pointer-events-none disabled:opacity-50 pointer-coarse:hidden"
      disabled={store.creatingProject}
      onclick={() => (hostMenuOpen = true)}
    >
      <Kbd variant="hint">{hostKey}</Kbd>
      Change machine
    </button>
  {/if}
  <button
    type="button"
    class="ml-auto flex h-6 items-center gap-1.5 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:ml-0 pointer-coarse:h-10 pointer-coarse:px-2.5 pointer-coarse:text-sm"
    onclick={onBack}
  >
    <Kbd variant="hint" class="pointer-coarse:hidden">esc</Kbd>
    Back
  </button>
</div>
