<script lang="ts" generics="Machine extends { id: string; label: string }">
  /**
   * The new project step: one line to type the name in, what the host will
   * make, and a bar of the keys that act on it. Each key is also a button, so
   * a pointer or a finger reaches the same actions; on touch the key labels
   * hide and Create takes the primary fill.
   *
   * The folder is said as a person names it — its own name (`My Website`
   * becomes `My-Website`) and the folder it goes in. The full path is only a
   * tooltip, so a person who does not think in paths is never asked to read one.
   */
  import { ChevronDown as CaretDownIcon, FolderPlus as FolderPlusIcon, LoaderCircle as LoaderIcon } from "@lucide/svelte";
  import { slide } from "svelte/transition";
  import { safeProjectDirName } from "@solus/contracts/project-folder-name";
  import Kbd from "../ui/Kbd.svelte";
  import { formatComboText } from "../../lib/keybindings/match";
  import HostMenu from "./HostMenu.svelte";
  import { folderLabel, newProjectPath } from "./lib/open-project-flow";
  import type { OpenProjectStore } from "./open-project.store.svelte";

  interface Props {
    store: OpenProjectStore;
    /** Widened to what the Open project dialog focuses across its steps. */
    inputEl?: HTMLInputElement | HTMLTextAreaElement | null;
    /** Every machine the project can go on; one machine is not a choice. */
    machines: readonly Machine[];
    hostMenuOpen?: boolean;
    layerEl: HTMLElement | null;
    onSelectHost: (machine: Machine) => void;
    onCreate: () => void;
    onChangeFolder: () => void;
    onBack: () => void;
  }

  let {
    store,
    inputEl = $bindable(null),
    machines,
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

  function selectHost(machine: Machine) {
    onSelectHost(machine);
    // The next step is the name, so the field takes focus back from the menu.
    requestAnimationFrame(() => inputEl?.focus());
  }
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

<dl class="m-0 grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 border-t border-border px-4 pb-3 pt-2.5 text-xs">
  <dt class="text-muted-foreground">Folder</dt>
  <dd id="new-project-folder" class="m-0 min-w-0 truncate text-(--solus-text-secondary)" title={fullPath}>
    {#if folderName}
      <span class="font-medium text-foreground">{folderName}</span> in {folderLabel(parent)}
    {:else}
      A new folder in {folderLabel(parent)}
    {/if}
  </dd>
  <dt class="text-muted-foreground">Machine</dt>
  <dd class="m-0 min-w-0">
    {#if machines.length > 1}
      <HostMenu
        {machines}
        currentId={store.serverId}
        bind:open={hostMenuOpen}
        {layerEl}
        onSelect={selectHost}
        triggerLabel="Run on {hostLabel}"
        triggerClass="-mx-1 flex h-5 max-w-full items-center gap-1 rounded px-1 text-(--solus-text-secondary) hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:h-8"
      >
        <span class="truncate">{hostLabel}</span>
        <CaretDownIcon size={11} class="shrink-0" />
      </HostMenu>
    {:else}
      <span class="block truncate text-(--solus-text-secondary)">{hostLabel}</span>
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
  {#if machines.length > 1}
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
