<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import DirectoryRowsSkeleton from "./DirectoryRowsSkeleton.svelte";
  import { fade, fly } from "svelte/transition";
  import { ModalResizeHandles, ResizableModal } from "../ui/modal-resize";
  import { expoOut } from "svelte/easing";
  import { Input } from "../ui/input";
  import { Button } from "../ui/button";
  import {
    Folder as FolderIcon,
    FolderPlus as FolderPlusIcon,
    HardDrive as DesktopTowerIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import ListGroup from "../ui/list-page/ListGroup.svelte";
  import VirtualList from "../ui/list-page/VirtualList.svelte";
  import DirectoryFilterBar from "./DirectoryFilterBar.svelte";
  import DirectoryNameRow from "./DirectoryNameRow.svelte";
  import DirectoryRow from "./DirectoryRow.svelte";
  import DirectoryEditStrip from "./DirectoryEditStrip.svelte";
  import DirectoryPathBar from "./DirectoryPathBar.svelte";
  import DirectoryPickerMenu from "./DirectoryPickerMenu.svelte";
  import DirectoryPlaces from "./DirectoryPlaces.svelte";
  import { memberPlacesFor, placesFor, type GitSection, type Place } from "./lib/picker-places";
  import { DirectoryEdits, type DirectoryChange } from "./lib/directory-edits.svelte";
  import {
    applyDirectoryChange,
    directoryItemHeight,
    directoryItemKey,
    directoryListItems,
    groupEntries,
  } from "./lib/directory-rows";
  import { BrowseHistory } from "./lib/browse-history.svelte";
  import {
    foldersStore,
    hosts,
    runtime,
  } from "../../contexts";
  import { getPopoverLayer } from "../popoverLayer.svelte";
  import { portal } from "../portal";
  import { blurActiveTextInputOnMobile } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { eventMatches, formatComboText } from "../../lib/keybindings/match";
  import { copyText, toasts } from "../../lib/toasts";
  import { abbreviateHome } from "../../lib/paths";
  import { fileManagerNameFor } from "../../lib/file-manager";
  import Kbd from "../ui/Kbd.svelte";
  import type { DirectoryEntry, DirectoryListResult, HostCapabilities } from "@solus/contracts/types";
  import type { HostApi } from "@solus/client-core/host-api";
  import {
    appendPathSegment,
    breadcrumbTrail,
    browsePathPlatform,
    browseDirectoryPath,
    browseLeafSegment,
    browseParentPath,
    ensureDirectoryPath,
    hasTrailingSeparator,
    inferFolderName,
    isRootedPath,
    joinBrowsePath,
    resolveRelativePath,
    type BrowsePathPlatform,
  } from "./lib/browse-path";

  interface Props {
    open: boolean;
    onClose: () => void;
    onSelect: (path: string) => void;
    initialPath?: string;
    title?: string;
    actionLabel?: string;
    fileName?: string;
    api: HostApi;
    hostLabel?: string;
    serverId: string;
    chooses?: (entry: DirectoryEntry) => boolean;
    onBack?: () => void;
    git?: {
      section: GitSection | null;
      onSection: (section: GitSection | null) => void;
      onPaste: (text: string) => boolean;
      content: Snippet;
    };
  }

  let {
    open = $bindable(),
    onClose,
    onSelect,
    initialPath,
    title = "Choose folder",
    actionLabel = "Select",
    fileName = undefined,
    api: host,
    hostLabel = undefined,
    serverId,
    chooses = undefined,
    onBack = undefined,
    git = undefined,
  }: Props = $props();
  const ownerDocument = getOwnerWindow().document;

  const layer = getPopoverLayer();

  let path = $state("");
  let relativeAnchor = $state("");
  let hostPlatform = $state<BrowsePathPlatform>("posix");
  let hostReady = $state(false);
  let entries = $state<DirectoryEntry[]>([]);
  let resolvedDirectory = $state("");
  let resolvedParentDirectory = $state<string | null>(null);
  let loading = $state(false);
  const isLoadingFolder = $derived(!hostReady || loading);
  let hasListing = $state(false);
  let loadError = $state<string | null>(null);
  let creating = $state(false);
  let reloadVersion = $state(0);
  let highlightedIndex = $state(-1);
  let showHidden = $state(false);
  let home = $state<DirectoryListResult | null>(null);
  let hasHomeListing = $state(false);
  let nameDraft = $state("");
  let popoverEl: HTMLDivElement | null = $state(null);
  const resizable = new ResizableModal("directory-picker");
  let pathInputEl: HTMLInputElement | null = $state(null);
  let listHeight = $state(0);
  let contextMenu = $state<{ x: number; y: number; entry: DirectoryEntry | null } | null>(null);
  const history = new BrowseHistory();

  const edits = new DirectoryEdits({
    api: () => host,
    directory: () => resolvedDirectory,
    platform: () => hostPlatform,
    siblingNames: () => entries.map((entry) => entry.name),
    onChanged: showChange,
  });
  const renaming = $derived(edits.edit?.kind === "rename" ? edits.edit : null);

  const hostCapabilities = $derived(hosts.get(serverId).capabilityRecord ?? null);
  const placesReady = $derived(hostReady && hasHomeListing);
  const sidebarLocations: Place[] = $derived(placesReady ? placesFor(hostPlatform, hostCapabilities, home) : []);
  const sidebarMembers: Place[] = $derived(placesReady ? memberPlacesFor(hostPlatform, hostCapabilities) : []);

  const directoryPath = $derived(browseDirectoryPath(path, hostPlatform));
  const leaf = $derived(browseLeafSegment(path, hostPlatform));
  const crumbs = $derived(breadcrumbTrail(path, hostPlatform));
  const rows = $derived.by(() => {
    const prefix = leaf.toLowerCase();
    const revealHidden = showHidden || leaf.startsWith(".");
    return groupEntries(
      entries.filter(
        (e) =>
          (e.isDir || !!chooses?.(e)) &&
          e.name.toLowerCase().startsWith(prefix) &&
          (revealHidden || !e.name.startsWith(".")),
      ),
    );
  });
  const listItems = $derived(directoryListItems(rows));

  const canGoUp = $derived(
    hasTrailingSeparator(path, hostPlatform) &&
      (browseParentPath(path, hostPlatform) !== null ||
        resolvedParentDirectory !== null),
  );
  const highlightedRow = $derived(rows[highlightedIndex] ?? null);
  const activeItemKey = $derived(
    highlightedIndex > 0 ? (highlightedRow?.path ?? null) : listItems[0] ? directoryItemKey(listItems[0]) : null,
  );

  const exactEntry = $derived(
    leaf ? (rows.find((e) => e.name === leaf) ?? null) : null,
  );
  const savingFile = $derived(fileName !== undefined);
  const selectedTarget = $derived(
    highlightedRow && !savingFile && (!chooses || chooses(highlightedRow)) ? highlightedRow : null,
  );
  const resolvedPath = $derived.by(() => {
    if (selectedTarget) return selectedTarget.path;
    if (chooses) return exactEntry && chooses(exactEntry) ? exactEntry.path : "";
    if (!resolvedDirectory) return resolveRelativePath(path, relativeAnchor, hostPlatform);
    if (!leaf) return resolvedDirectory;
    return exactEntry?.path ?? joinBrowsePath(resolvedDirectory, leaf, hostPlatform);
  });
  const willCreate = $derived(
    !chooses &&
      !selectedTarget &&
      !isLoadingFolder &&
      path.trim().length > 0 &&
      (leaf ? exactEntry === null : !!loadError),
  );
  const trimmedName = $derived(nameDraft.trim());
  const nameIsValid = $derived(
    trimmedName.length > 0 && !trimmedName.includes("/") && !trimmedName.includes("\\"),
  );
  const willReplace = $derived(
    savingFile && !leaf && entries.some((e) => !e.isDir && e.name === trimmedName),
  );
  const submitLabel = $derived.by(() => {
    if (!savingFile) return willCreate ? `Create & ${actionLabel}` : actionLabel;
    if (willCreate) return `Create & ${actionLabel}`;
    return willReplace ? "Replace" : actionLabel;
  });
  const targetName = $derived(inferFolderName(resolvedPath || path, hostPlatform));

  $effect(() => {
    if (!open) return;
    nameDraft = fileName ?? "";
  });

  const shouldAutofocus = $derived(!runtime.shouldSuppressFocus);
  const activeDescendant = $derived(
    highlightedRow ? `directory-option-${highlightedIndex}` : undefined,
  );
  const recentProjects = $derived(
    foldersStore.recentProjectsFor(serverId),
  );

  const fileManager = $derived(
    hosts.get(serverId)?.me.may("host.local.window") ? hosts.get(serverId)?.capabilityRecord?.fileManager : undefined,
  );
  const fileManagerName = $derived(fileManager ? fileManagerNameFor(fileManager) : null);

  function handleBackdropMousedown(e: MouseEvent) {
    if (e.target === e.currentTarget) onClose();
  }

  $effect(() => {
    if (!open) return;

    const browseApi = host;
    let cancelled = false;
    hostReady = false;
    hasListing = false;
    path = "";
    entries = [];
    resolvedDirectory = "";
    resolvedParentDirectory = null;
    highlightedIndex = -1;
    loadError = null;
    home = null;
    hasHomeListing = false;
    contextMenu = null;
    edits.cancel();

    blurActiveTextInputOnMobile();

    if (shouldAutofocus) requestAnimationFrame(() => pathInputEl?.focus());

    void foldersStore.loadRecentProjects(serverId);
    void browseApi.listDirectory("~", true).catch(() => null).then((listing) => {
      if (cancelled) return;
      home = listing;
      hasHomeListing = true;
    });

    const showStartFolder = (capabilities: HostCapabilities | null) => {
      hostPlatform = browsePathPlatform(capabilities?.platform, initialPath);
      const seed = initialPath || capabilities?.projectsBaseDirectory || "~";
      relativeAnchor = isRootedPath(seed, hostPlatform)
        ? seed
        : capabilities?.projectsBaseDirectory || "~";
      path = ensureDirectoryPath(seed, hostPlatform);
      history.reset(path);
      hostReady = true;
      reloadVersion++;
      if (shouldAutofocus) requestAnimationFrame(() => pathInputEl?.focus());
    };
    const browsedHost = hosts.get(serverId);
    const refreshed = browsedHost.refresh("capabilities").then(() => browsedHost.capabilityRecord ?? null, () => null);
    untrack(() => {
      const known = browsedHost.capabilityRecord;
      if (known) showStartFolder(known);
      else void refreshed.then((capabilities) => {
        if (!cancelled) showStartFolder(capabilities);
      });
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!open || !hostReady || !directoryPath) return;
    const request = resolveRelativePath(directoryPath, relativeAnchor, hostPlatform);
    if (!request) return;
    void reloadVersion;
    const browseApi = host;
    let cancelled = false;
    loading = true;
    loadError = null;
    resolvedParentDirectory = null;
    edits.cancel();
    browseApi
      .listDirectory(request, true, true)
      .then((result) => {
        if (cancelled) return;
        entries = result.entries;
        resolvedDirectory = result.currentPath;
        resolvedParentDirectory = result.parentPath;
        loadError = result.error;
        loading = false;
        hasListing = true;
        highlightedIndex = -1;
      })
      .catch(() => {
        if (cancelled) return;
        loading = false;
        hasListing = true;
        entries = [];
        loadError = "Couldn’t load this folder. Check the connection and try again.";
      });
    return () => {
      cancelled = true;
    };
  });

  function showFolder(next: string) {
    highlightedIndex = -1;
    if (browseDirectoryPath(next, hostPlatform) !== directoryPath) loading = true;
    path = next;
    focusFilter();
  }

  function navigateTo(next: string) {
    git?.onSection(null);
    history.visit(browseDirectoryPath(next, hostPlatform));
    showFolder(next);
  }

  function goBack() {
    const previous = history.back();
    if (previous) showFolder(previous);
  }

  function goForward() {
    const following = history.forward();
    if (following) showFolder(following);
  }

  function setLeaf(next: string) {
    if (git?.onPaste(next)) return;
    highlightedIndex = -1;
    if (next === "~") path = ensureDirectoryPath("~", hostPlatform);
    else path = isRootedPath(next, hostPlatform) ? next : `${directoryPath}${next}`;
    history.visit(browseDirectoryPath(path, hostPlatform));
  }

  function navigateUp() {
    if (!hasTrailingSeparator(path, hostPlatform)) return;
    const parent =
      browseParentPath(path, hostPlatform) ?? resolvedParentDirectory;
    if (parent) navigateTo(ensureDirectoryPath(parent, hostPlatform));
  }

  function openRow(row: DirectoryEntry) {
    if (chooses?.(row)) onSelect(row.path);
    else navigateTo(appendPathSegment(path, row.name, hostPlatform));
  }

  function commit(directory: string) {
    onSelect(savingFile ? joinBrowsePath(directory, trimmedName, hostPlatform) : directory);
  }

  async function submit() {
    await edits.settled();
    if (renaming || isLoadingFolder || creating || !resolvedPath) return;
    if (savingFile && !nameIsValid) return;
    if (!willCreate) {
      commit(resolvedPath);
      return;
    }
    creating = true;
    try {
      const result = await host.createDirectory(resolvedPath);
      if (result.error) {
        loadError = result.error;
        return;
      }
      commit(result.path);
    } catch {
      loadError = "Couldn’t create this folder. Check the connection and try again.";
    } finally {
      creating = false;
    }
  }

  async function openInFileManager(target = resolvedDirectory) {
    if (!target) return;
    const opened = await host.openInFileManager(target).catch(() => false);
    if (!opened) toasts.error(`Couldn’t open this folder in ${fileManagerName}`);
  }

  function focusFilter() {
    if (shouldAutofocus) requestAnimationFrame(() => pathInputEl?.focus());
  }

  async function startNewFolder() {
    contextMenu = null;
    await finishNaming();
    if (renaming || isLoadingFolder || loadError) return;
    const error = await edits.createFolder(willCreate ? leaf : "");
    if (error) toasts.error(error);
  }

  function showChange(change: DirectoryChange) {
    if (isLoadingFolder) return;
    const highlightedPath = highlightedRow?.path;
    const followsChange = change.kind === "created" || change.entry.path === highlightedPath;
    const nextPath = followsChange && change.kind !== "removed" ? change.path : highlightedPath;
    if (change.kind !== "removed" && change.name.startsWith(".")) showHidden = true;
    path = directoryPath;
    applyDirectoryChange(entries, change);
    highlightedIndex = rows.findIndex((row) => row.path === nextPath);
    if (change.kind === "created" && highlightedRow) edits.startRename(highlightedRow);
  }

  async function finishNaming() {
    if (!renaming) return;
    if (edits.nameProblem || edits.error) edits.cancel();
    else await edits.commit();
    await tick();
    if (!edits.edit && ownerDocument.activeElement === ownerDocument.body) focusFilter();
  }

  async function commitName() {
    await edits.commit();
    if (!edits.edit) focusFilter();
  }

  function handleMousedownCapture(e: MouseEvent) {
    if (renaming && e.target instanceof Element && !e.target.closest("[data-directory-name]")) void finishNaming();
  }

  function openRowMenu(index: number, event: MouseEvent) {
    highlightedIndex = index;
    contextMenu = { x: event.clientX, y: event.clientY, entry: rows[index] };
  }

  function openMenuFromKeyboard() {
    const rect = ownerDocument.getElementById(`directory-option-${highlightedIndex}`)?.getBoundingClientRect();
    const anchor = rect ?? pathInputEl?.getBoundingClientRect();
    if (!anchor) return;
    contextMenu = { x: anchor.left + 24, y: anchor.bottom, entry: highlightedRow };
  }

  async function copyPath(target: string) {
    await copyText(target);
    toasts.success("Path copied", { description: abbreviateHome(target) });
  }

  function trapFocus(e: KeyboardEvent) {
    if (!popoverEl) return;
    const focusable = Array.from(
      popoverEl.querySelectorAll<HTMLElement>(
        'button, [href], input, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (el) =>
        !el.hasAttribute("disabled") &&
        el.getAttribute("tabindex") !== "-1" &&
        el.offsetParent !== null,
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = ownerDocument.activeElement instanceof HTMLElement ? ownerDocument.activeElement : null;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function runFolderShortcut(e: KeyboardEvent): boolean {
    if (eventMatches(e, { code: "BracketLeft", mod: true })) goBack();
    else if (eventMatches(e, { code: "BracketRight", mod: true })) goForward();
    else if (eventMatches(e, { code: "KeyN", alt: true })) void startNewFolder();
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) openMenuFromKeyboard();
    else if (!highlightedRow) return false;
    else if (e.key === "F2") edits.startRename(highlightedRow);
    else if (eventMatches(e, { code: "Backspace", mod: true })) edits.startTrash(highlightedRow);
    else return false;
    return true;
  }

  function moveHighlight(offset: number) {
    if (rows.length > 0) highlightedIndex = Math.min(Math.max(highlightedIndex + offset, 0), rows.length - 1);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Tab") {
      trapFocus(e);
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      (onBack ?? onClose)();
      return;
    }

    if (git?.section) return;

    if (runFolderShortcut(e)) {
      e.preventDefault();
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (highlightedRow && !(e.metaKey || e.ctrlKey)) openRow(highlightedRow);
      else void submit();
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveHighlight(1);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      moveHighlight(-1);
      return;
    }

    if (e.key === "ArrowRight") {
      if (!highlightedRow || chooses?.(highlightedRow)) return;
      e.preventDefault();
      openRow(highlightedRow);
      return;
    }

    if ((e.key === "ArrowLeft" || e.key === "Backspace") && hasTrailingSeparator(path, hostPlatform)) {
      e.preventDefault();
      navigateUp();
    }
  }

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => open });
</script>

{#if open && layer.el}
  <div
    use:portal={layer.el}
    class="fixed inset-0 z-[200] flex items-center justify-center overflow-hidden overscroll-contain"
    role="presentation"
    onmousedown={handleBackdropMousedown}
    onmousedowncapture={handleMousedownCapture}
    transition:fade={{ duration: 120 }}
  >
    <div class="pointer-events-none absolute inset-0 modal-backdrop" aria-hidden="true"></div>
    <div
      bind:this={popoverEl}
      id="directory-picker"
      style={resizable.style}
      class="relative flex h-[clamp(28rem,65vh,43rem)] w-[clamp(42rem,72vw,64rem)] max-w-full origin-top overflow-hidden overscroll-contain
        rounded-2xl bg-popover text-foreground
        shadow-[0_1.5rem_4rem_-1rem_rgba(28,22,15,0.34),0_0.0625rem_0.1875rem_rgba(28,22,15,0.10)]
        dark:shadow-[0_1.5rem_4rem_-1rem_rgba(0,0,0,0.55),inset_0_0_0_0.0625rem_var(--border)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="directory-picker-title"
      tabindex="-1"
      onkeydown={handleKeyDown}
      transition:fly={{ y: 10, duration: 220, easing: expoOut }}
    >
      <DirectoryPlaces
        locations={sidebarLocations}
        members={sidebarMembers}
        recents={placesReady
          ? recentProjects.slice(0, 6).map((project) => ({
              label: project.folderName,
              path: ensureDirectoryPath(project.path, hostPlatform),
            }))
          : []}
        activePath={path}
        onNavigate={navigateTo}
        gitSection={git?.section}
        onGitSection={git?.onSection}
      />

      <div class="@container/picker flex min-h-0 min-w-0 flex-1 flex-col">
        <header class="flex h-14 shrink-0 items-center gap-3 px-4">
          <span
            id="directory-picker-title"
            class="min-w-0 flex-1 truncate text-[length:calc(var(--text-workspace-chrome)+2px)] font-semibold tracking-[-0.013em]"
          >
            {title}
          </span>
          {#if hostLabel}
            <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <DesktopTowerIcon size={14} class="shrink-0" />
              <span class="truncate">{hostLabel}</span>
            </span>
            <span class="h-4 w-px shrink-0 bg-[var(--hairline-strongest)]" aria-hidden="true"></span>
          {/if}
          <button
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-muted-foreground shadow-[0_0_0_0.5px_var(--hairline-strongest)] outline-none hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:size-11"
            onclick={onClose}
            aria-label="Close"
          >
            <XIcon size={12} />
          </button>
        </header>

        {#if git?.section}
          {@render git.content()}
        {:else}
        <div class="flex shrink-0 items-center gap-2 px-3">
          <DirectoryPathBar
            {crumbs}
            canGoBack={history.canGoBack}
            canGoForward={history.canGoForward}
            {canGoUp}
            onBack={goBack}
            onForward={goForward}
            onUp={navigateUp}
            onNavigate={navigateTo}
          />
        </div>

        <DirectoryFilterBar
          bind:inputEl={pathInputEl}
          value={leaf}
          placeholder={git ? "Filter, or paste a Git URL" : "Filter folders"}
          {willCreate}
          {showHidden}
          canCreateFolder={!isLoadingFolder && !loadError && !!resolvedDirectory}
          listExpanded={!isLoadingFolder && !loadError}
          {activeDescendant}
          onInput={setLeaf}
          onToggleHidden={() => {
            showHidden = !showHidden;
            highlightedIndex = -1;
          }}
          onNewFolder={() => void startNewFolder()}
        />

        <DirectoryEditStrip {edits} onSettled={focusFilter} />

        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="virtual-scroll mt-1.5 min-h-0 flex-1 overflow-hidden [overscroll-behavior-y:contain]"
          class:is-stale={isLoadingFolder && hasListing}
          aria-busy={isLoadingFolder}
          bind:clientHeight={listHeight}
          id="directory-picker-list"
          role="listbox"
          aria-label="Folders"
          tabindex={-1}
          onclick={(e) => {
            if (e.target instanceof Element && !e.target.closest('[role="option"]')) highlightedIndex = -1;
          }}
          oncontextmenu={(e) => {
            e.preventDefault();
            contextMenu = { x: e.clientX, y: e.clientY, entry: null };
          }}
        >
          {#if isLoadingFolder && !hasListing}
            <div class="h-full overflow-hidden" aria-live="polite">
              <DirectoryRowsSkeleton />
            </div>
          {:else if loadError}
            <div
              class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
              role="alert"
            >
              <FolderIcon size={20} class="text-(--solus-status-error)" />
              <span class="text-pretty text-xs text-(--solus-text-tertiary)">{loadError}</span>
              {#if willCreate}
                <span class="text-pretty text-xs text-(--solus-text-tertiary)">
                  Press <Kbd variant="hint">↵</Kbd> to create “{targetName}”.
                </span>
              {/if}
              <div class="flex items-center gap-2">
                {#if canGoUp}
                  <Button variant="ghost" onclick={navigateUp}>Go up</Button>
                {/if}
                <Button variant="ghost" onclick={() => reloadVersion++}>Retry</Button>
              </div>
            </div>
          {:else if willCreate && rows.length === 0}
            <div
              class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
            >
              <FolderPlusIcon size={20} class="text-(--solus-text-muted)" />
              <span class="text-pretty text-xs text-(--solus-text-tertiary)">
                Press <Kbd variant="hint">↵</Kbd> to create “{targetName}” and {actionLabel.toLowerCase()} it.
              </span>
            </div>
          {:else if rows.length === 0}
            <div
              class="flex h-full flex-col items-center justify-center gap-2"
            >
              <FolderIcon size={20} class="text-(--solus-text-muted)" />
              <span class="text-xs text-(--solus-text-tertiary)">
                {leaf ? "No matching folders" : "Empty"}
              </span>
            </div>
          {:else if listHeight > 0}
            <VirtualList
              items={listItems}
              height={listHeight}
              itemSize={(index) => directoryItemHeight(listItems[index])}
              keyOf={directoryItemKey}
              activeKey={activeItemKey}
              overscan={5}
              showScrollbar
            >
              {#snippet children(item, _index, style)}
                {#if item.kind === "heading"}
                  <div {style} class="px-3.5 select-none" role="presentation">
                    <ListGroup label={item.label} count={item.count} collapsible={false}>
                      {#snippet children()}{/snippet}
                    </ListGroup>
                  </div>
                {:else}
                  {@const { entry, index } = item}
                  <div {style} class="px-2" role="presentation">
                    {#if renaming?.entry.path === entry.path}
                      <DirectoryNameRow
                        id={`directory-option-${index}`}
                        {entry}
                        name={renaming.name}
                        problem={edits.error ?? edits.nameProblem}
                        isBusy={edits.isBusy}
                        onInput={(name) => edits.setName(name)}
                        onCommit={() => void commitName()}
                        onCancel={() => {
                          edits.cancel();
                          focusFilter();
                        }}
                      />
                    {:else}
                      <DirectoryRow
                        id={`directory-option-${index}`}
                        name={entry.name}
                        selected={index === highlightedIndex}
                        isRepo={entry.isRepo}
                        isProject={entry.isProject}
                        branch={entry.branch}
                        isFile={!entry.isDir}
                        onSelect={() => (highlightedIndex = index)}
                        onOpen={() => openRow(entry)}
                        onContextMenu={(event) => openRowMenu(index, event)}
                      />
                    {/if}
                  </div>
                {/if}
              {/snippet}
            </VirtualList>
          {/if}
        </div>

        <footer class="flex h-14 min-w-0 shrink-0 items-center gap-2 border-t border-[var(--hairline)] px-4">
          {#if savingFile}
            <label class="flex min-w-0 flex-1 items-center gap-2">
              <span class="shrink-0 text-xs text-muted-foreground">Name</span>
              <Input
                bind:value={nameDraft}
                type="text"
                class="h-8 min-w-0 flex-1 text-workspace-chrome"
                placeholder="File name"
                spellcheck={false}
                autocomplete="off"
                autocapitalize="off"
                dictation={false}
                aria-label="File name"
                aria-invalid={!nameIsValid}
                onkeydown={(e) => {
                  // The dialog's own handler treats ↑↓←/Backspace as folder
                  // navigation, which would eat ordinary text editing here.
                  e.stopPropagation();
                  if (e.key === "Escape") onClose();
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  void submit();
                }}
              />
            </label>
          {:else}
            <div class="flex min-w-0 flex-1 items-center gap-4 text-xs whitespace-nowrap text-muted-foreground">
              {#if runtime.hasKeyboardPointer}
                <span class="flex items-center gap-1.5 @max-[40rem]/picker:hidden">Look inside <Kbd variant="keycap">→</Kbd></span>
                <span class="flex items-center gap-1.5 @max-[40rem]/picker:hidden">Up <Kbd variant="keycap">←</Kbd></span>
              {/if}
            </div>
          {/if}
          {#if fileManagerName}
            <Button
              variant="ghost"
              class="shrink-0 text-workspace-chrome text-muted-foreground @max-[32rem]/picker:hidden"
              disabled={isLoadingFolder || !resolvedDirectory}
              onclick={() => void openInFileManager()}
            >
              Open in {fileManagerName}
            </Button>
          {/if}
          <Button variant="ghost" class="shrink-0 text-workspace-chrome" onclick={onBack ?? onClose}>{onBack ? "Back" : "Cancel"}</Button>
          <Button
            class="shrink-0 px-3.5 text-workspace-chrome"
            disabled={isLoadingFolder || creating || !resolvedPath || (savingFile && !nameIsValid)}
            onclick={() => void submit()}
          >
            {creating ? "Creating" : submitLabel}
            {#if !savingFile}
              <span class="inline-block max-w-36 truncate align-bottom">“{targetName}”</span>
            {/if}
            {#if runtime.hasKeyboardPointer}
              <span class="font-normal opacity-70" aria-hidden="true">{formatComboText({ mod: true, code: "Enter" })}</span>
            {/if}
          </Button>
        </footer>
        {/if}
      </div>
      <ModalResizeHandles modal={resizable} label="Resize folder picker" />
    </div>
  </div>
  {#if contextMenu}
    {@const menu = contextMenu}
    <DirectoryPickerMenu
      x={menu.x}
      y={menu.y}
      entry={menu.entry}
      {fileManagerName}
      portalTarget={layer.el}
      onNewFolder={() => void startNewFolder()}
      onRename={(entry) => edits.startRename(entry)}
      onTrash={(entry) => edits.startTrash(entry)}
      onCopyPath={() => void copyPath(menu.entry?.path ?? resolvedDirectory)}
      onOpenInFileManager={() => void openInFileManager(menu.entry?.path)}
      onClose={() => {
        contextMenu = null;
        if (!edits.edit) focusFilter();
      }}
    />
  {/if}
{/if}

<style>
  .virtual-scroll :global([data-virtual-list]) {
    touch-action: pan-y;
  }

  .virtual-scroll {
    transition: opacity 0.12s ease;
  }
  .virtual-scroll.is-stale {
    opacity: 0.55;
    transition: opacity 0.2s ease 0.3s;
  }
  @media (prefers-reduced-motion: reduce) {
    .virtual-scroll,
    .virtual-scroll.is-stale {
      transition: none;
    }
  }
</style>
