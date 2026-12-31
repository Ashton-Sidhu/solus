<script lang="ts">
  import { cleanPastedCloneCommand } from "./lib/clone-url";
  import { fade, fly } from "svelte/transition";
  import { expoOut } from "svelte/easing";
  import {
    ChevronDown as CaretDownIcon,
    FolderOpen as FolderOpenIcon,
    FolderPlus as FolderPlusIcon,
    HardDrive as DesktopTowerIcon,
    Search as MagnifyingGlassIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { runtime, serversStore } from "../../contexts";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { blurActiveTextInputOnMobile } from "../../lib/inputFocus";
  import { eventMatches, formatComboText } from "../../lib/keybindings/match";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { abbreviateHome } from "../../lib/paths";
  import { getPopoverLayer } from "../popoverLayer.svelte";
  import { portal } from "../portal";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import HostCombobox from "./HostCombobox.svelte";
  import { hostOptionOf } from "./lib/host-options";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import { hostIsCloud } from "./lib/managed-host";
  import NewProjectPanel from "../projects/NewProjectPanel.svelte";
  import { openProjectStore as store } from "./open-project.store.svelte";
  import OpenProjectFooter from "./OpenProjectFooter.svelte";
  import OpenProjectPalette from "./OpenProjectPalette.svelte";
  import OpenProjectHome from "./OpenProjectHome.svelte";

  interface Props {
    localIdentity?: { name: string; email: string } | null;
  }

  let { localIdentity = null }: Props = $props();

  const browseCombo = { mod: true, code: "KeyO" };
  const hostCombo = { alt: true, code: "KeyH" };
  const folderCombo = { alt: true, code: "KeyF" };
  const newProjectCombo = { alt: true, code: "KeyN" };

  const layer = getPopoverLayer();

  let dialogEl: HTMLDivElement | null = $state(null);
  let inputEl: HTMLInputElement | null = $state(null);
  let nameEl: HTMLInputElement | null = $state(null);
  let hostMenuOpen = $state(false);
  let protocolMenuOpen = $state(false);
  let projectMenuOpen = $state(false);

  const isShown = $derived(store.isOpen && store.step !== "browse");
  const machines = $derived(serversStore.executionServers);
  const canChangeHost = $derived(machines.length > 1 && store.canChangeHost);
  const selectedHost = $derived(machines.find((host) => host.id === store.serverId));
  const newFolder = $derived(store.step === "new" && !store.newProject?.fromFolders);
  const tailLogLine = $derived(store.logLines.at(-1) ?? "");

  $effect(() => {
    if (!isShown || store.newProject?.isCreating) return;
    const target = store.step === "cloning" ? dialogEl : newFolder ? nameEl : inputEl;
    if (!target) return;
    blurActiveTextInputOnMobile();
    if (runtime.shouldSuppressFocus) return;
    const frame = requestAnimationFrame(() => target.focus());
    return () => cancelAnimationFrame(frame);
  });

  function submit() {
    void store.submit();
  }

  function create() {
    void store.createNewProject();
  }

  function selectHost(id: string) {
    const host = machines.find((machine) => machine.id === id);
    if (host) store.selectHost(host);
  }

  function focusField(event: Event) {
    event.preventDefault();
    (newFolder ? nameEl : inputEl)?.focus();
  }

  function leave() {
    if (store.step === "new") store.back();
    else store.dismiss();
  }

  function trapFocus(e: KeyboardEvent) {
    if (!dialogEl) return;
    const focusable = Array.from(
      dialogEl.querySelectorAll<HTMLElement>('button, [href], input, textarea, [tabindex]:not([tabindex="-1"])'),
    ).filter((el) => !el.hasAttribute("disabled") && el.getAttribute("tabindex") !== "-1" && el.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function runShortcut(e: KeyboardEvent): boolean {
    if (store.step === "cloning" || store.newProject?.isCreating) return false;
    if (eventMatches(e, hostCombo) && canChangeHost) hostMenuOpen = true;
    else if (eventMatches(e, browseCombo) && store.serverId) store.browseFolders();
    else if (eventMatches(e, newProjectCombo) && store.step === "home" && !store.request) store.startNewProject();
    else if (eventMatches(e, folderCombo) && store.clonesSelection) store.browseCloneParent();
    else return false;
    return true;
  }

  function runListKey(e: KeyboardEvent): boolean {
    if (store.step === "cloning") return false;
    if (e.key === "Enter" && store.step === "new" && (e.metaKey || e.ctrlKey || document.activeElement === nameEl)) {
      create();
      return true;
    }
    if (newFolder) return false;
    if (e.key === "Enter") {
      if (document.activeElement instanceof HTMLButtonElement && !e.metaKey && !e.ctrlKey) return false;
      submit();
      return true;
    }
    if ((store.step === "new" && document.activeElement !== inputEl) || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return false;
    store.moveSelection(e.key === "ArrowDown" ? 1 : -1);
    return true;
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (hostMenuOpen || protocolMenuOpen || projectMenuOpen || e.isComposing || store.newProject?.isCreating) return;
    if (e.key === "Tab") {
      trapFocus(e);
      return;
    }
    if (e.key === "Escape") leave();
    else if (!runShortcut(e) && !runListKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  $effect(() => {
    if (!isShown || store.step === "projects") return;
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  });

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => isShown });
</script>

{#snippet hostChip()}
  {#if canChangeHost}
    <HostCombobox
      label="Run on"
      heading="Run on"
      options={hostDisplay.rows(machines, (machine) => machine.id).map((machine) => hostOptionOf(machine, serversStore))}
      selected={store.serverId ? [store.serverId] : []}
      canPin
      bind:open={hostMenuOpen}
      onSelect={selectHost}
      onCloseAutoFocus={focusField}
    >
      {#snippet trigger({ props })}
      <button {...props} type="button" aria-label="Run on {store.hostName}" class="flex h-7 max-w-52 shrink-0 items-center gap-1.5 rounded-md px-2 text-workspace-chrome text-muted-foreground
        [transition:background-color_var(--duration-quick)_var(--ease-premium)] motion-reduce:transition-none
        hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:h-11"
      >
      {#if selectedHost?.os || hostIsCloud(selectedHost) || !store.hostIsLocal}
        <HostOperatingSystemIcon os={selectedHost?.os} cloud={hostIsCloud(selectedHost)} size={14} class="shrink-0" />
      {:else}
        <DesktopTowerIcon size={14} class="shrink-0" />
      {/if}
      <span class="truncate" title="Change machine ({formatComboText(hostCombo)})">{store.hostLabel || "This computer"}</span>
      <CaretDownIcon size={12} class="shrink-0" />
      </button>
      {/snippet}
    </HostCombobox>
  {/if}
{/snippet}

{#snippet otherWays()}
  <Button
    variant="ghost"
    class="-ml-2.5 min-w-0 gap-2 overflow-hidden text-[0.8125rem] text-muted-foreground pointer-coarse:h-11"
    disabled={!store.serverId}
    onclick={() => store.browseFolders()}
  >
    <FolderOpenIcon size={14} class="shrink-0" />
    <span class="truncate">Browse folders…</span>
    <span class="shrink-0 font-normal pointer-coarse:hidden">{formatComboText(browseCombo)}</span>
  </Button>
  {#if !store.request}
    <Button
      variant="ghost"
      class="min-w-0 gap-2 overflow-hidden text-[0.8125rem] text-muted-foreground pointer-coarse:h-11"
      disabled={!store.serverId}
      title="New project ({formatComboText(newProjectCombo)})"
      onclick={() => store.startNewProject()}
    >
      <FolderPlusIcon size={14} class="shrink-0" />
      <span class="truncate">New project…</span>
    </Button>
  {/if}
{/snippet}

{#if isShown && store.step === "projects"}
  <OpenProjectPalette {machines} />
{:else if isShown && layer.el}
  <div
    use:portal={layer.el}
    class="fixed inset-0 z-[200] flex items-start justify-center overflow-hidden overscroll-contain modal-backdrop px-4 pt-[12vh] text-xs"
    role="presentation"
    onmousedown={(e) => e.target === e.currentTarget && !store.newProject?.isCreating && store.dismiss()}
    transition:fade={{ duration: 120 }}
  >
    <div
      bind:this={dialogEl}
      id="open-project"
      inert={store.newProject?.isCreating}
      class="flex {store.step === 'new' && store.newProject?.fromFolders ? 'h-[min(80dvh,33rem)]' : 'max-h-[min(80dvh,44rem)]'} w-full {newFolder ? 'max-w-[36rem]' : 'max-w-[42rem]'} origin-top flex-col overflow-hidden overscroll-contain
        rounded-2xl bg-popover text-foreground outline-none
        shadow-[0_1.5rem_4rem_-1rem_rgba(28,22,15,0.34),0_0.0625rem_0.1875rem_rgba(28,22,15,0.10)]
        dark:shadow-[0_1.5rem_4rem_-1rem_rgba(0,0,0,0.55),inset_0_0_0_0.0625rem_var(--border)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="open-project-title"
      tabindex="-1"
      transition:fly={{ y: 10, duration: 220, easing: expoOut }}
    >
      {#if store.step === "new" && store.newProject}
        <NewProjectPanel
          {store}
          project={store.newProject}
          layerEl={layer.el}
          browseKey={formatComboText(browseCombo)}
          {hostChip}
          bind:inputEl
          bind:nameEl
          bind:menuOpen={projectMenuOpen}
          onChoose={submit}
          onCreate={create}
        />
      {:else if store.step === "cloning"}
        <header class="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
          <h2 id="open-project-title" class="m-0 min-w-0 flex-1 truncate text-sm font-medium">Cloning {store.selectedRepository?.name ?? "the repository"}</h2>
          <Button variant="ghost" size="icon-xs" class="-mr-1.5 text-muted-foreground pointer-coarse:size-11" onclick={() => store.dismiss()} aria-label="Close">
            <XIcon size={14} />
          </Button>
        </header>
        <div class="flex flex-col gap-3 px-5 pb-6 pt-[1.125rem]">
          <p class="m-0 truncate text-muted-foreground" title={store.destinationPreview ?? undefined}>
            {abbreviateHome(store.destinationPreview ?? store.projectsRoot)} on {store.hostName}
          </p>
          <div class="relative h-[0.1875rem] overflow-hidden rounded-full bg-muted">
            <div class="clone-bar absolute inset-y-0 left-0 w-[32%] rounded-full bg-primary"></div>
          </div>
          <p class="m-0 h-4 truncate text-muted-foreground" role="status">{tailLogLine}</p>
          <p class="m-0 text-pretty leading-relaxed text-muted-foreground">
            {store.request
              ? "You can close this. Solus adds the folder when the clone finishes."
              : "You can close this. The project opens when the clone finishes."}
          </p>
        </div>
      {:else}
        <div class="flex h-12 shrink-0 items-center gap-3 border-b border-border pl-5 pr-3">
          <MagnifyingGlassIcon size={16} class="shrink-0 text-muted-foreground" />
          <Input
            bind:ref={inputEl}
            bind:value={() => store.homeQuery, (query) => store.setHomeQuery(query)}
            oninputcapture={cleanPastedCloneCommand}
            bare
            class="h-full min-w-0 flex-1 text-workspace-chrome text-foreground"
            placeholder="Folder name, path, or Git URL"
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            dictation={false}
            role="combobox"
            aria-label="Folder name, path, or Git URL"
            aria-autocomplete="list"
            aria-expanded={store.rows.length > 0}
            aria-controls="open-project-list"
            aria-activedescendant={store.selectedRow ? `open-project-option-${store.selectedIndex}` : undefined}
          />
          <h2 id="open-project-title" class="m-0 max-w-[40%] shrink-0 truncate text-workspace-chrome font-normal text-muted-foreground">{store.purposeLabel}</h2>
          {@render hostChip()}
        </div>
        <div class="min-h-0 overflow-y-auto">
          <OpenProjectHome {store} onSubmit={submit} />
        </div>
        <OpenProjectFooter {store} onSubmit={submit} layerEl={layer.el} bind:protocolMenuOpen {localIdentity} leading={otherWays} />
      {/if}
    </div>
  </div>
{/if}

<style>
  .clone-bar {
    animation: clone-sweep 1.1s ease-in-out infinite;
  }
  @keyframes clone-sweep {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(320%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .clone-bar {
      animation: none;
      width: 100%;
      opacity: 0.5;
    }
  }
</style>
