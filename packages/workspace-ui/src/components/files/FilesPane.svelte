<script lang="ts">
  import { FILE_TREE_ICONS } from "@solus/client-core/file-icons";
  import { joinHostPath, relativeHostPath } from "@solus/contracts/host-path";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import {
    FileTree,
    type ContextMenuItem,
    type FileTreeCompositionOptions,
    type FileTreeRenameEvent,
  } from "@pierre/trees";
  import {
    RotateCw as ArrowClockwiseIcon,
    Check as CheckIcon,
    FilePlus as FilePlusIcon,
    FileText as FileTextIcon,
    Folder as FolderIcon,
    FolderPlus as FolderPlusIcon,
    FolderTree as FileTreeIcon,
    LoaderCircle as LoaderIcon,
    PenLine as PenLineIcon,
    CircleAlert as WarningCircleIcon,
    Copy as CopyIcon,
    Download as DownloadIcon,
  } from "@lucide/svelte";
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { Button } from "../ui/button";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import type { FilePreviewPage, IpcContext, ProjectFileMutation } from "@solus/contracts/types";
  import type { HostApi } from "@solus/client-core/host-api";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { FILE_TREE_THEME_CSS } from "../../lib/fileTreeTheme";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import type FilePreviewStream from "../artifact/FilePreviewStream.svelte";
  import type { FileSaveState } from "../artifact/FilePreviewStream.svelte";
  import FileViewSelect from "./FileViewSelect.svelte";
  import type MarkdownFileSurface from "./MarkdownFileSurface.svelte";
  import { readPositionedFile } from "./lib/reading-position";
  import FilesPreview from "./FilesPreview.svelte";
  import {
    initialMarkdownFileViewMode,
    isMarkdownFile,
    MARKDOWN_FILE_VIEW_OPTIONS,
    persistMarkdownFileViewMode,
    type MarkdownFileViewMode,
  } from "./lib/markdown-file";
  import {
    HTML_FILE_VIEW_OPTIONS,
    initialHtmlFileViewMode,
    isHtmlFile,
    persistHtmlFileViewMode,
    type HtmlFileViewMode,
  } from "./lib/html-file";
  import type { NonTextFile } from "./lib/non-text-file";
  import FilesPaneSkeleton from "./FilesPaneSkeleton.svelte";
  import CodeIntelPopover from "../code-intel/CodeIntelPopover.svelte";
  import { FileSymbols } from "./lib/file-symbols.svelte";
  import FilesTreeContextMenu from "./FilesTreeContextMenu.svelte";
  import { canSaveCheckoutFile, saveCheckoutFile } from "./lib/save-checkout-file";
  import { fileOpenPath, fileOpenRoute, openFileAction } from "./lib/file-open-actions";
  import {
    addTreePath,
    canonicalTreePath,
    creationDirectoryFor,
    entryDisplayName,
    isFolderPath,
    parentDirectoryOf,
    placeholderEntryPath,
    removeTreePath,
    renameTreePath,
    type FileTreeEntryKind,
  } from "./lib/file-tree-mutations";
  import { toasts } from "../../lib/toasts";
  import { getWorkspaceContext, hosts, runtime } from "../../contexts";
  import { isStackedPane } from "../../lib/pane-width";
  import { underStrip } from "../ui/lib/pane-strip";
  import * as Resizable from "../ui/resizable";
  import {
    paneBoundsPercent,
    percentToPixels,
    pixelsToPercent,
  } from "../../lib/resizablePane";
  import { comboHint } from "../../lib/keybindings/manifest";

  const treeHint = comboHint("files-pane.toggle-tree");

  interface Props {
    /** The host the files are on, which signs the URLs media loads from. */
    serverId: string;
    api: HostApi;
    ctx: IpcContext;
    cwd: string;
    positionScope: string;
    isDark: boolean;
    requestedFile?: { path?: string; line?: number };
    bordered?: boolean;
    onClose: () => void;
  }

  let { serverId, api, ctx, cwd, positionScope, isDark, requestedFile, bordered = true, onClose }: Props = $props();
  /** Creating, renaming, deleting, and editing files is the host's to give (permissions.md): a guest reads them. */
  const canWriteFiles = $derived(hosts.get(serverId)?.me.may("host.files.write") ?? true);

  const session = getWorkspaceContext();
  const openRoute = $derived(fileOpenRoute(serverId));
  const canSaveFile = $derived(canSaveCheckoutFile(serverId));
  let linkedDirectories = $state<string[]>([]);

  function isLinkedPath(path: string): boolean {
    return linkedDirectories.some((directory) => path.startsWith(directory) || path === directory.slice(0, -1));
  }

  function saveFile(path: string) {
    void saveCheckoutFile({ serverId, api, ctx, cwd, path });
  }

  function saveSelectedAsWork() {
    if (!selectedPath || selectedContents === null) return;
    const content = markdownSurfaceRef?.currentContents() ?? selectedContents;
    void session.saveFileAsWork({ serverId, cwd: root || cwd, path: selectedPath }, content);
  }
  // Under the companion strip there is no floating cluster to reserve room for.
  const isUnderStrip = underStrip();

  // Only the Files row in the environment section, and its ⌥⇧; binding, ask for
  // the tree. Every other way in — a code span, the file picker, a search hit, a
  // diff symbol — names one file, and that file is what the user came to read.
  let treeCollapsed = $state(Boolean(requestedFile?.path));

  const TREE_MIN_WIDTH = 192;
  const TREE_MAX_WIDTH = 480;
  // Keep at least this much room for the editor when clamping the tree width.
  const EDITOR_MIN_WIDTH = 280;
  const TREE_WIDTH_KEY = "solus-files-tree-width";
  let panelWidth = $state(0);
  // The tree and the file it opens are two columns; below 30rem of *pane* they
  // cannot both be read, so the split turns vertical. `panelWidth` is this
  // pane's own box, already bound below — the window it sits in was never the
  // question, and a 380px files pane on a 27" display used to get the
  // two-column answer.
  const stacked = $derived(isStackedPane(panelWidth));
  let treeWidth = $state(
    clampTreeWidth(Number(localStorage.getItem(TREE_WIDTH_KEY)) || 256),
  );
  let isResizing = $state(false);
  let treePane: ReturnType<typeof Resizable.Pane> | undefined = $state();
  const treeMaxWidth = $derived(
    panelWidth > 0
      ? Math.max(
          TREE_MIN_WIDTH,
          Math.min(TREE_MAX_WIDTH, panelWidth - EDITOR_MIN_WIDTH),
        )
      : TREE_MAX_WIDTH,
  );
  const treeBounds = $derived(
    paneBoundsPercent(panelWidth, TREE_MIN_WIDTH, treeMaxWidth),
  );
  const treeDefaultSize = $derived(
    panelWidth > 0 ? pixelsToPercent(treeWidth, panelWidth) : 32,
  );
  // PaneForge re-derives the group's layout from every pane's `defaultSize`
  // whenever a pane's constraints change — and the constraints below all move
  // with `panelWidth`, which settles a frame after mount. So the collapsed
  // state has to be readable here; collapsing imperatively is undone by the
  // next recompute. A zero default validates to `collapsedSize`.
  const treePaneSize = $derived(
    treeCollapsed ? 0 : stacked ? 35 : treeDefaultSize,
  );

  let loading = $state(false);
  let error = $state<string | null>(null);
  let root = $state("");
  // Everything the tree draws: indexed files plus the folders no file reveals.
  // Folder entries carry a trailing slash, which is how the tree tells them apart.
  let treePaths = $state<string[]>([]);
  const filePaths = $derived(treePaths.filter((path) => !isFolderPath(path)));
  const symbols = new FileSymbols(() => ({ api, ctx, cwd: root || cwd, path: selectedPath }));
  let revealEpoch = $state(0);
  let selectedLine = $state<number | undefined>();
  let fileLoadGeneration = 0;
  let treeLoadGeneration = 0;
  let selectedPath = $state<string | null>(null);
  let selectedContents = $state<string | null>(null);
  let selectedReadOnly = $state(false);
  let selectedTruncated = $state(false);
  let selectedPositionKey = $state("");
  let selectedPage = $state<FilePreviewPage | null>(null);
  let fileLoading = $state(false);
  // The first open continues the load skeleton. Later switches delay theirs.
  let hasShownFile = $state(false);
  let selectedNonText = $state<NonTextFile | null>(null);
  let fileError = $state<string | null>(null);
  let saveState = $state<FileSaveState>("idle");
  let markdownSurfaceRef: MarkdownFileSurface | null = $state(null);
  let filePreviewRef: FilePreviewStream | null = $state(null);
  let markdownViewMode = $state<MarkdownFileViewMode>("rendered");
  let htmlContents = $state("");
  let htmlSourceMounted = $state(false);
  let htmlViewMode = $state<HtmlFileViewMode>("preview");
  let treeHost: HTMLDivElement | undefined = $state();
  let treeInstance: FileTree | null = $state(null);
  let renderedTreePaths: string[] | null = null;
  // The row the user picked, which is where the header's create buttons act.
  // `null` means nothing is picked and they act on the project root — the pane
  // opens a file on its own, so the open file is not evidence of a choice.
  let pickedPath = $state<string | null>(null);
  const newEntryDirectory = $derived(
    pickedPath ? creationDirectoryFor(pickedPath, isFolderPath(pickedPath)) : "",
  );
  let contextMenu = $state<{ x: number; y: number; path: string; isFolder: boolean } | null>(null);
  let closeTreeContextMenu: ((options?: { restoreFocus?: boolean }) => void) | null = null;
  const isSelectedMarkdown = $derived(
    selectedPath ? isMarkdownFile(selectedPath) : false,
  );
  const isSelectedHtml = $derived(selectedPath ? isHtmlFile(selectedPath) : false);
  // The open file's pill shows only when one of its actions does: an empty
  // pill would still paint its shadow.
  const hasFileActions = $derived(
    (saveState === "conflict" && !!selectedPath)
      || (!!selectedPath && canSaveFile && (selectedContents !== null || !!selectedNonText))
      || (selectedContents !== null && !selectedTruncated && !selectedPage)
      || (isSelectedMarkdown && !selectedPage)
      || (isSelectedHtml && !selectedTruncated && !selectedPage),
  );
  const showsHtmlPreview = $derived(
    isSelectedHtml && htmlViewMode === "preview" && !selectedTruncated,
  );

  async function selectHtmlView(mode: HtmlFileViewMode) {
    if (mode === "preview") {
      const editor = filePreviewRef;
      await editor?.flushSave();
      if (editor !== filePreviewRef) return;
      htmlContents = editor?.getCurrentContents() ?? htmlContents;
    }
    if (mode === "source") htmlSourceMounted = true;
    htmlViewMode = mode;
    persistHtmlFileViewMode(mode);
  }

  const readOnlyLabel = $derived(
    selectedTruncated ? "Truncated — read only" : selectedReadOnly ? "Read only" : "",
  );

  const saveIndicator = $derived.by(() => {
    if (selectedTruncated || selectedReadOnly) return null;
    if (saveState === "dirty") {
      return { kind: "dirty" as const, label: "Unsaved changes", color: "text-(--warning)" };
    }
    if (saveState === "saving") {
      return { kind: "saving" as const, label: "Saving…", color: "text-(--solus-text-tertiary)" };
    }
    if (saveState === "saved") {
      return { kind: "saved" as const, label: "Saved", color: "text-(--solus-status-complete)" };
    }
    if (saveState === "conflict") {
      return { kind: "error" as const, label: "File changed on disk", color: "text-(--solus-status-error)" };
    }
    if (saveState === "error") {
      return { kind: "error" as const, label: "Save failed", color: "text-(--solus-status-error)" };
    }
    return null;
  });

  async function copyContents() {
    const contents = markdownSurfaceRef?.currentContents() ?? filePreviewRef?.getCurrentContents() ?? selectedContents;
    if (contents === null) return;
    try {
      await navigator.clipboard.writeText(contents);
      toasts.success("File contents copied");
    } catch {
      toasts.error("Could not copy file contents");
    }
  }

  useScope("files-pane");
  useKeybinding("files-pane.close", () => closePane());
  useKeybinding("files-pane.focus-search", () => treeInstance?.openSearch());
  useKeybinding("files-pane.next-file", () => moveSelection(1));
  useKeybinding("files-pane.prev-file", () => moveSelection(-1));
  useKeybinding("files-pane.toggle-tree", () => toggleTree());
  useKeybinding("files-pane.toggle-markdown", () => toggleMarkdownView());

  function closePane() {
    onClose();
    requestInputFocus();
  }

  function toggleTree() {
    treeCollapsed = !treeCollapsed;
    if (treeCollapsed) treePane?.collapse();
    else treePane?.expand();
    requestInputFocus();
  }

  async function selectMarkdownView(mode: MarkdownFileViewMode) {
    await markdownSurfaceRef?.prepareModeChange(mode);
    markdownViewMode = mode;
    persistMarkdownFileViewMode(mode);
  }

  function toggleMarkdownView() {
    if (!isSelectedMarkdown) return;
    void selectMarkdownView(markdownViewMode === "rendered" ? "source" : "rendered");
  }

  // Clamp the tree width to its bounds, but never so wide that the editor falls
  // below EDITOR_MIN_WIDTH once the pane's own width is known.
  function clampTreeWidth(width: number) {
    const ceiling =
      panelWidth > 0
        ? Math.max(
            TREE_MIN_WIDTH,
            Math.min(TREE_MAX_WIDTH, panelWidth - EDITOR_MIN_WIDTH),
          )
        : TREE_MAX_WIDTH;
    return Math.min(ceiling, Math.max(TREE_MIN_WIDTH, width));
  }

  function persistTreeWidth() {
    localStorage.setItem(TREE_WIDTH_KEY, String(treeWidth));
  }

  function handleTreeLayout(layout: number[]) {
    if (stacked || layout.length !== 2 || panelWidth <= 0) return;
    // The tree is the trailing pane, as it is in the diff panel. A collapsing
    // one reports its way down to zero here before `onCollapse` flips the flag,
    // and clamping those frames would persist the minimum over the width the
    // user chose — so take a width only while the pane still has one.
    const width = percentToPixels(layout[1], panelWidth);
    if (width < TREE_MIN_WIDTH) return;
    treeWidth = clampTreeWidth(width);
    if (!isResizing) persistTreeWidth();
  }

  function handleTreeDragging(dragging: boolean) {
    isResizing = dragging;
    if (!dragging) persistTreeWidth();
  }

  async function loadFiles() {
    const generation = ++treeLoadGeneration;
    loading = true;
    error = null;
    const result = await api.listProjectFiles(ctx, {
      cwd,
      includeEmptyDirectories: true,
      includeLinkedDirectories: true,
    });
    if (generation !== treeLoadGeneration) return;
    if (result.ok) {
      root = result.root;
      linkedDirectories = result.linkedDirectories ?? [];
      treePaths = [...result.files, ...(result.emptyDirectories ?? [])];
      if (!requestedFile?.path && (!selectedPath || !result.files.includes(selectedPath))) {
        selectedPath = result.files[0] ?? null;
        if (selectedPath) void openFile(selectedPath);
      }
    } else {
      error = result.error;
      treePaths = [];
      if (!requestedFile?.path) {
        selectedPath = null;
        selectedContents = null;
      }
    }
    loading = false;
  }

  async function openFile(path: string, focusEditor = false, line?: number) {
    symbols.lookup = null;
    const generation = ++fileLoadGeneration;
    revealEpoch += 1;
    selectedPath = path;
    selectedLine = line;
    const scope = positionScope;
    const positionKey = JSON.stringify([scope, relativeHostPath(cwd, path) ?? path]);
    selectedPositionKey = positionKey;
    markdownViewMode = initialMarkdownFileViewMode(path, line);
    htmlViewMode = initialHtmlFileViewMode(path);
    syncTreeSelection(path);
    selectedContents = null;
    selectedReadOnly = false;
    selectedTruncated = false;
    selectedPage = null;
    fileError = null;
    selectedNonText = null;
    fileLoading = true;
    saveState = "idle";
    const result = await readPositionedFile(
      (textPage) => api.readProjectFile(ctx, { path, cwd, textPage }),
      scope, positionKey, line,
    ).catch((cause) => ({
      ok: false as const,
      error: cause instanceof Error ? cause.message : "The host could not send this file.",
    }));
    if (generation !== fileLoadGeneration) return;
    if (result.ok) selectedPositionKey = JSON.stringify([scope, result.displayPath]);
    if (result.ok && result.kind !== "text") {
      selectedPath = result.displayPath;
      syncTreeSelection(selectedPath);
      selectedNonText = result;
    } else if (result.ok) {
      selectedPath = result.displayPath;
      syncTreeSelection(selectedPath);
      selectedContents = result.contents;
      htmlContents = result.contents;
      htmlSourceMounted = htmlViewMode === "source";
      // A file too large to load whole is served as a prefix; editing it would
      // save the truncation back over the original.
      selectedReadOnly = result.isReadOnly;
      selectedTruncated = result.truncated === true;
      selectedPage = result.page ?? null;
      // Half a document previews as a broken page. Both surfaces fall back to
      // the bytes that actually arrived.
      if (selectedTruncated || selectedPage) {
        markdownViewMode = "source";
        htmlViewMode = "source";
      }
    } else {
      fileError = result.error;
    }
    fileLoading = false;
    hasShownFile = true;
    if (focusEditor && result.ok && result.kind === "text") {
      await tick();
      // Pierre restores its row focus after selection closes the tree search.
      // Wait until that commit finishes or it can take focus back from the
      // editor, for both pointer clicks and Enter from the search field.
      requestAnimationFrame(() => {
        if (generation !== fileLoadGeneration) return;
        if (isMarkdownFile(path)) markdownSurfaceRef?.focus();
        else filePreviewRef?.focus();
      });
    }
  }

  function moveSelection(delta: number) {
    if (filePaths.length === 0) return;
    const base = selectedPath ? filePaths.indexOf(selectedPath) : -1;
    const next = Math.min(filePaths.length - 1, Math.max(0, (base === -1 ? 0 : base) + delta));
    void openFile(filePaths[next]);
  }

  // The tree notifies selection listeners synchronously from inside `select()`
  // and `deselect()`, so this flag reliably marks the resulting callback as the
  // pane's own bookkeeping rather than a row the user picked.
  let isSyncingTreeSelection = false;

  function syncTreeSelection(path: string) {
    if (!treeInstance) return;
    isSyncingTreeSelection = true;
    try {
      for (let parent = parentDirectoryOf(path); parent; parent = parentDirectoryOf(parent.slice(0, -1))) {
        const directory = treeInstance.getItem(parent);
        if (directory?.isDirectory()) directory.expand();
      }
      const current = treeInstance.getSelectedPaths();
      if (current.length === 1 && current[0] === path) {
        treeInstance.scrollToPath(path, { offset: "nearest" });
        return;
      }
      for (const currentPath of current) treeInstance.getItem(currentPath)?.deselect();
      treeInstance.getItem(path)?.select();
      treeInstance.scrollToPath(path, { offset: "nearest" });
    } finally {
      isSyncingTreeSelection = false;
    }
  }

  async function mutate(mutation: ProjectFileMutation): Promise<boolean> {
    if (isLinkedPath(mutation.path) || (mutation.op === "rename" && isLinkedPath(mutation.toPath))) {
      toasts.error("Linked folders are read-only.");
      return false;
    }
    const result = await api.mutateProjectFile(ctx, {
      cwd: root || cwd,
      mutation,
    });
    if (!result.ok) toasts.error(result.error);
    return result.ok;
  }

  /**
   * Create the entry under a placeholder name, then hand the user its rename
   * input. Deferring the write until they commit a name looks tidier but leaves
   * the row describing nothing: the tree treats an unchanged name as a no-op and
   * never reports it, so the row would survive with no file behind it.
   */
  async function startCreate(directory: string, kind: FileTreeEntryKind) {
    if (!treeInstance) return;
    const placeholder = placeholderEntryPath(directory, kind, new Set(treePaths));
    const created = await mutate(
      kind === "folder"
        ? { op: "createFolder", path: placeholder }
        : { op: "createFile", path: placeholder },
    );
    if (!created || !treeInstance) return;
    addTreePath(treePaths, placeholder);
    treeInstance.add(placeholder);
    if (kind === "file") void openFile(placeholder);
    // `startRenaming` expands the ancestors it needs, so the input is on screen.
    treeInstance.startRenaming(placeholder);
  }

  // The tree has already moved the row by the time this runs, so a failed disk
  // write has to put it back rather than merely report itself.
  function handleTreeRename(event: FileTreeRenameEvent) {
    void commitTreeRename(
      canonicalTreePath(event.sourcePath, event.isFolder),
      canonicalTreePath(event.destinationPath, event.isFolder),
    );
  }

  async function commitTreeRename(source: string, destination: string) {
    if (!(await mutate({ op: "rename", path: source, toPath: destination }))) {
      treeInstance?.move(destination, source);
      return;
    }

    const moved = renameTreePath(treePaths, source, destination);
    renameTreePath(linkedDirectories, source, destination);
    // The open file keeps its buffer and simply answers to the new path.
    const followed = selectedPath ? moved.find((entry) => entry.from === selectedPath) : undefined;
    if (followed) selectedPath = followed.to;
    if (pickedPath === source) pickedPath = destination;
  }

  async function deleteEntry(path: string) {
    const isFolder = isFolderPath(path);
    if (!(await mutate({ op: "delete", path }))) return;
    treeInstance?.remove(path, isFolder ? { recursive: true } : undefined);
    const removed = selectedPath !== null
      && (selectedPath === path || (isFolder && selectedPath.startsWith(path)));
    // A pick naming something deleted would send the next create into a folder
    // that is gone, so it falls back to the project root.
    if (pickedPath !== null && (pickedPath === path || pickedPath.startsWith(path))) {
      pickedPath = null;
    }
    removeTreePath(treePaths, path);
    removeTreePath(linkedDirectories, path);
    toasts.success(`Deleted ${entryDisplayName(path)}`);
    if (!removed) return;
    selectedPath = null;
    selectedContents = null;
    const next = filePaths[0];
    if (next) void openFile(next);
  }

  function openContextMenu(
    item: ContextMenuItem,
    x: number,
    y: number,
    close: (options?: { restoreFocus?: boolean }) => void,
  ) {
    closeTreeContextMenu = close;
    contextMenu = {
      x,
      y,
      path: canonicalTreePath(item.path, item.kind === "directory"),
      isFolder: item.kind === "directory",
    };
  }

  function closeContextMenu() {
    contextMenu = null;
    // The tree keeps its row in a "menu open" state until it is told otherwise.
    const close = closeTreeContextMenu;
    closeTreeContextMenu = null;
    close?.({ restoreFocus: false });
  }

  /** Right-click plus a per-row button. Touch has no right-click and no hover,
   *  so on a phone the button is the only way in and has to stay on screen. */
  function treeComposition(): FileTreeCompositionOptions {
    return {
      contextMenu: {
        enabled: true,
        triggerMode: "both",
        buttonVisibility: runtime.isTouchDevice ? "always" : "when-needed",
        onOpen: (item, context) =>
          openContextMenu(item, context.anchorRect.left, context.anchorRect.bottom, context.close),
        onClose: () => {
          closeTreeContextMenu = null;
          contextMenu = null;
        },
      },
    };
  }

  function mountTree() {
    if (!treeHost || treeInstance) return;
    const tree = new FileTree({
      icons: FILE_TREE_ICONS,
      paths: treePaths,
      flattenEmptyDirectories: true,
      initialExpansion: "closed",
      search: true,
      searchBlurBehavior: "retain",
      renaming: canWriteFiles ? {
        canRename: (item) => !isLinkedPath(item.path),
        onRename: handleTreeRename,
        onError: (message) => toasts.error(message),
      } : undefined,
      composition: treeComposition(),
      onSelectionChange: (selectedPaths) => {
        const next = selectedPaths[0] ?? null;
        const item = next ? tree.getItem(next) : null;
        const isDirectory = item?.isDirectory() === true;
        if (next && !isSyncingTreeSelection) pickedPath = canonicalTreePath(next, isDirectory);
        // A directory row click already toggles expansion natively; only clear
        // the directory's selection so the open file keeps its highlight.
        if (isDirectory) {
          item?.deselect();
          if (selectedPath) syncTreeSelection(selectedPath);
          return;
        }
        if (next && next !== selectedPath) void openFile(next, true);
      },
      unsafeCSS: `
        [data-type='item'][data-item-selected='true']::before {
          outline-color: transparent !important;
        }
        [data-file-tree-virtualized-root]:has([data-file-tree-search-input]:focus)
          [data-type='item'][data-item-focused='true']:not([data-item-selected='true']) {
          background-color: var(--trees-bg-muted);
          --truncate-marker-background-overlay-color: var(--trees-bg-muted);
        }
        [data-file-tree-virtualized-root]:has([data-file-tree-search-input]:focus)
          [data-type='item'][data-item-focused='true']:not([data-item-selected='true'])::before {
          outline-color: transparent;
        }
        ${FILE_TREE_THEME_CSS}
        [data-file-tree-search-container] {
          padding-top: 0.375rem;
          padding-right: calc(var(--trees-padding-inline) + 2.125rem);
          margin-bottom: 0.625rem;
        }
        [data-file-tree-search-input] {
          min-width: 0;
          caret-color: AccentColor;
        }
        [data-item-rename-input] {
          caret-color: AccentColor;
        }
        [data-file-tree-search-input]::selection,
        [data-item-rename-input]::selection {
          background-color: Highlight;
          color: HighlightText;
        }
      `,
    });
    tree.render({ containerWrapper: treeHost });
    treeInstance = tree;
  }

  // Clicking the tree's empty space unpicks the current row, which is the only
  // way back to the project root once a row has been picked. The listener goes
  // on the host rather than the markup because rows live in the tree's shadow
  // DOM: the click is composed, so the row is found in the composed path.
  function unpickOnBackgroundClick(event: MouseEvent) {
    const onRow = event
      .composedPath()
      .some((node) => node instanceof HTMLElement && node.dataset.type === "item");
    if (!onRow) pickedPath = null;
  }

  onMount(() => {
    mountTree();
    return () => {
      treeInstance?.cleanUp();
      treeInstance = null;
    };
  });

  $effect(() => {
    const host = treeHost;
    if (!host) return;
    host.addEventListener("click", unpickOnBackgroundClick);
    return () => host.removeEventListener("click", unpickOnBackgroundClick);
  });

  // Re-clamp when the pane itself resizes so a stored width can't squeeze the
  // editor below its floor on a narrower pane.
  $effect(() => {
    if (panelWidth <= 0) return;
    const clamped = clampTreeWidth(treeWidth);
    if (clamped !== treeWidth) treeWidth = clamped;
  });

  $effect(() => {
    const targetApi = api;
    const targetCwd = cwd;
    if (!targetApi || !targetCwd) return;
    // The IPC context contains window and settings state. Neither changes the
    // filesystem target, so do not let an unrelated context update reload the
    // tree. A different host or directory still starts a fresh load.
    untrack(() => {
      closeContextMenu();
      root = "";
      linkedDirectories = [];
      selectedPath = null;
      selectedContents = null;
      fileLoadGeneration += 1;
      void loadFiles();
    });
  });

  let lastPositionScope = untrack(() => positionScope);
  $effect(() => {
    const scope = positionScope;
    const request = requestedFile;
    const path = request?.path ?? (scope !== lastPositionScope ? untrack(() => selectedPath) : null);
    lastPositionScope = scope;
    void api;
    void cwd;
    if (path) untrack(() => void openFile(path, !!request?.path, request?.line));
  });

  $effect(() => {
    if (!treeInstance) {
      mountTree();
      return;
    }
    // Identity, not contents: a mutation the tree performed itself is written
    // back into `treePaths` in place, and re-seeding the tree from it would
    // throw away the row's expansion and rename state for nothing.
    if (renderedTreePaths !== treePaths) {
      renderedTreePaths = treePaths;
      treeInstance.resetPaths(treePaths);
    }
  });

  // The row's menu button has to become permanent when the pane crosses into a
  // touch layout, where nothing hovers it into view.
  $effect(() => {
    const composition = treeComposition();
    treeInstance?.setComposition(composition);
  });

  $effect(() => {
    if (selectedPath && filePaths.includes(selectedPath)) syncTreeSelection(selectedPath);
  });
</script>

{#snippet newFileIcon()}<FilePlusIcon strokeWidth={1.5} class="size-4" />{/snippet}
{#snippet newFolderIcon()}<FolderPlusIcon strokeWidth={1.5} class="size-4" />{/snippet}
{#snippet refreshIcon()}<ArrowClockwiseIcon strokeWidth={1.5} class="size-4" />{/snippet}
{#snippet saveAsWorkIcon()}<FileTextIcon strokeWidth={1.5} class="size-4" />{/snippet}
{#snippet fileTreeIcon()}<FileTreeIcon strokeWidth={1.5} class="size-4" />{/snippet}

<!-- One button in the file toolbar pill. -->
{#snippet treeAction(label: string, onclick: () => void, icon: Snippet, hint?: string, pressed?: boolean)}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <Button
          {...tooltipProps}
          variant="ghost"
          size="icon-sm"
          class="{PAGE_PILL_ICON_BTN} cursor-pointer"
          aria-label={label}
          aria-pressed={pressed}
          {onclick}
        >
          {@render icon()}
        </Button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={hint ? `${label} (${hint})` : label} />
  </TooltipUI.Root>
{/snippet}

<!-- The raised pane cluster here is two 1.625rem pills (maximize, close),
     0.375rem apart, plus the 0.625rem right inset and one more gap. -->
<div
  class={`flex h-full min-h-0 min-w-0 flex-col bg-(--solus-container-bg) ${isUnderStrip() ? "" : "pointer-fine:[--solus-pane-chrome-inset:4.625rem]"} ${bordered ? "border-l border-(--solus-container-border)" : ""}`}
  bind:clientWidth={panelWidth}
>
  <!-- In-content path line on the shared chrome centreline: the file actions
       sit at its right end and the pane's close lives in the floating
       PaneChrome cluster, which the right gutter reserves room for. -->
  <div
    class="workspace-titlebar flex h-(--solus-chrome-row-h) shrink-0 items-center gap-2 pr-[max(0.75rem,var(--solus-pane-chrome-inset,0px))] pl-[max(0.75rem,var(--solus-chrome-lead-inset,0px))]"
  >
    <div class="flex min-w-0 flex-1 items-center gap-2">
      {#if selectedPath}
        <FileIcon path={selectedPath} />
        <div class="min-w-0 truncate text-sm">
          <span class="text-(--solus-text-tertiary)">{parentDirectoryOf(selectedPath)}</span><span class="text-(--solus-text-primary)">{entryDisplayName(selectedPath)}</span>
        </div>
        {#if readOnlyLabel}
          <span class="shrink-0 text-xs text-(--solus-text-tertiary)" role="status">
            {readOnlyLabel}
          </span>
        {:else if saveIndicator}
          <TooltipUI.Root>
            <TooltipUI.Trigger>
              {#snippet child({ props: tooltipProps })}
                <span
                  {...tooltipProps}
                  role="status"
                  aria-label={saveIndicator.label}
                  class="no-drag inline-flex size-5 shrink-0 items-center justify-center rounded-full transition-colors duration-150 {saveIndicator.color}"
                >
                  {#if saveIndicator.kind === "dirty"}
                    <PenLineIcon size={13} strokeWidth={1.75} aria-hidden="true" />
                  {:else if saveIndicator.kind === "saving"}
                    <LoaderIcon size={13} strokeWidth={1.75} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  {:else if saveIndicator.kind === "saved"}
                    <CheckIcon size={14} strokeWidth={2} aria-hidden="true" />
                  {:else}
                    <WarningCircleIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                  {/if}
                </span>
              {/snippet}
            </TooltipUI.Trigger>
            <TooltipUI.Content value={saveIndicator.label} />
          </TooltipUI.Root>
        {/if}
      {:else}
        <FolderIcon size={13} weight="duotone" class="shrink-0 text-(--solus-text-tertiary)" />
        <div class="min-w-0 truncate text-sm text-(--solus-text-primary)">
          Files
        </div>
      {/if}
    </div>
    <!-- The open file's actions and its view share one pill, the same shape
         as the file tree's pill beside it. -->
    {#if hasFileActions}
      <div role="group" aria-label="Open file actions" class={PAGE_PILL_GROUP}>
        {#if saveState === "conflict" && selectedPath}
          {@const path = selectedPath}
          {@render treeAction("Reload file", () => void openFile(path), refreshIcon)}
        {/if}
        {#if selectedPath && canSaveFile && (selectedContents !== null || selectedNonText)}
          {@const path = selectedPath}
          {#snippet downloadIcon()}<DownloadIcon strokeWidth={1.5} class="size-4" />{/snippet}
          {@render treeAction("Save file", () => saveFile(path), downloadIcon)}
        {/if}
        {#if selectedContents !== null && !selectedTruncated && !selectedPage}
          {#snippet copyIcon()}<CopyIcon strokeWidth={1.5} class="size-4" />{/snippet}
          {@render treeAction("Copy contents", copyContents, copyIcon)}
        {/if}
        {#if isSelectedMarkdown && !selectedPage}
          {#if selectedContents !== null && !selectedTruncated}
            {@render treeAction("Save as work", saveSelectedAsWork, saveAsWorkIcon)}
          {/if}
          <FileViewSelect
            options={MARKDOWN_FILE_VIEW_OPTIONS}
            value={markdownViewMode}
            onSelect={selectMarkdownView}
            ariaLabel="Markdown file view"
          />
        {:else if isSelectedHtml && !selectedTruncated && !selectedPage}
          <FileViewSelect
            options={HTML_FILE_VIEW_OPTIONS}
            value={htmlViewMode}
            onSelect={selectHtmlView}
            ariaLabel="HTML file view"
          />
        {/if}
      </div>
    {/if}
    <!-- A plain group, not ButtonGroup: that primitive squares the inner
         corners and joins borders, and a pill wants neither. -->
    <div role="group" aria-label="File actions" class={PAGE_PILL_GROUP}>
      {#if canWriteFiles && !isLinkedPath(newEntryDirectory)}
        {@render treeAction("New file", () => void startCreate(newEntryDirectory, "file"), newFileIcon)}
        {@render treeAction("New folder", () => void startCreate(newEntryDirectory, "folder"), newFolderIcon)}
      {/if}
      {@render treeAction("Refresh files", () => void loadFiles(), refreshIcon)}
      {@render treeAction(treeCollapsed ? "Show file tree" : "Hide file tree", toggleTree, fileTreeIcon, treeHint, !treeCollapsed)}
    </div>
  </div>

  <Resizable.PaneGroup
    direction={stacked ? "vertical" : "horizontal"}
    keyboardResizeBy={2}
    class="min-h-0 flex-1"
    onLayoutChange={handleTreeLayout}
  >
    <Resizable.Pane order={1} minSize={stacked ? 45 : 0}>
      <FilesPreview
        {api} {ctx} cwd={root || cwd} {serverId} {isDark}
        showSkeleton={(loading && treePaths.length === 0) || (fileLoading && !hasShownFile)}
        {fileLoading} {fileError}
        {selectedPath} {selectedNonText} {selectedContents} {selectedPage} {selectedPositionKey} {selectedLine} {revealEpoch}
        {isSelectedMarkdown} {markdownViewMode} {isSelectedHtml} {htmlViewMode} {htmlSourceMounted} {showsHtmlPreview}
        {htmlContents} isReadOnly={selectedReadOnly || !canWriteFiles} {symbols}
        readPage={(path, index, revision) => api.readProjectFile(ctx, { path, cwd, textPage: { index, revision } })}
        reload={(path) => void openFile(path)}
        onSaveStateChange={(state) => { saveState = state; }}
        onContentsChange={(contents) => { htmlContents = contents; }}
        bind:markdownSurfaceRef
        bind:filePreviewRef
      />
    </Resizable.Pane>

    <Resizable.Handle
      aria-label="Resize file tree"
      disabled={treeCollapsed || stacked}
      class={treeCollapsed || stacked ? "hidden" : ""}
      onDraggingChange={handleTreeDragging}
    />

    <Resizable.Pane
      bind:this={treePane}
      order={2}
      defaultSize={treePaneSize}
      minSize={stacked ? 20 : treeBounds.min}
      maxSize={stacked ? 55 : treeBounds.max}
      collapsedSize={0}
      collapsible
      onCollapse={() => (treeCollapsed = true)}
      onExpand={() => (treeCollapsed = false)}
      class="tree-pane"
    >
      <aside
        class="flex h-full min-h-48 w-full flex-col border-t border-(--solus-container-border) md:min-h-0 md:border-t-0 md:border-l"
        aria-hidden={treeCollapsed}
      >
        <div class="min-h-0 flex-1 overflow-hidden">
          {#if loading && treePaths.length === 0}
            <FilesPaneSkeleton variant="tree" />
          {:else if error}
            <div class="flex gap-2 p-3 text-xs text-(--solus-status-error)">
              <WarningCircleIcon size={14} weight="fill" class="mt-0.5 shrink-0" />
              <span class="min-w-0">{error}</span>
            </div>
          {:else if treePaths.length === 0}
            <div class="p-3 text-xs text-(--solus-text-tertiary)">No files found.</div>
          {:else}
            <div
              bind:this={treeHost}
              class="files-tree h-full min-h-0 overflow-auto"
              style="-webkit-overflow-scrolling:touch; overscroll-behavior-y:contain"
            ></div>
          {/if}
        </div>
      </aside>
    </Resizable.Pane>
  </Resizable.PaneGroup>
</div>

{#if contextMenu}
  {@const target = contextMenu}
  {@const isLinked = isLinkedPath(target.path)}
  {@const absolutePath = !isLinked && openRoute ? fileOpenPath(openRoute, root || cwd, target.path, target.isFolder) : null}
  {@const copyPath = root ? joinHostPath(root, target.isFolder ? target.path.slice(0, -1) : target.path) : null}
  {#if canWriteFiles || absolutePath || copyPath}
    <FilesTreeContextMenu
      x={target.x}
      y={target.y}
      name={entryDisplayName(target.path)}
      {openRoute}
      {absolutePath}
      {copyPath}
      isFolder={target.isFolder}
      onSave={canSaveFile && !target.isFolder ? () => saveFile(target.path) : undefined}
      canWrite={canWriteFiles && !isLinked}
      onOpen={(action) => void openFileAction(action, {
        serverId, api, ctx, cwd: root || cwd, path: target.path, isFolder: target.isFolder,
        fallbackTerminalId: session.settings.fallbackTerminal ?? undefined,
      })}
      onCreate={(kind) => void startCreate(creationDirectoryFor(target.path, target.isFolder), kind)}
      onRename={() => treeInstance?.startRenaming(target.path)}
      onDelete={() => void deleteEntry(target.path)}
      onClose={closeContextMenu}
    />
  {/if}
{/if}

<style>
  .tree-pane {
    transition: flex-grow 180ms cubic-bezier(0.2, 0, 0, 1);
  }
  .files-tree {
    --trees-bg-override: transparent;
    --trees-fg-override: var(--solus-text-secondary);
    --trees-fg-muted-override: var(--solus-text-tertiary);
    --trees-bg-muted-override: var(--wash-2);
    --trees-accent-override: var(--solus-accent);
    --trees-border-color-override: var(--solus-container-border);
    --trees-selected-fg-override: var(--solus-text-primary);
    /* Neutral, like the sidebar's active row: the accent no longer marks a
       selection. Hover is a lighter wash so the open file still stands out. */
    --trees-selected-bg-override: var(--solus-surface-hover);
    --trees-selected-focused-border-color-override: transparent;
    --trees-focus-ring-color-override: var(--solus-accent);
    --trees-scrollbar-thumb-override: var(--solus-scroll-thumb);
    --trees-font-family-override:
      -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui,
      sans-serif;
    --trees-font-size-override: 0.75rem;
    --trees-padding-inline-override: 0.625rem;
    --trees-density-override: 0.75;
    --trees-scrollbar-gutter-override: 0.1875rem;
    --trees-search-bg-override: var(--solus-input-bg-soft);
    --trees-search-fg-override: var(--solus-text-primary);
    --trees-status-added-override: var(--solus-status-complete);
    --trees-status-modified-override: var(--solus-accent);
    --trees-status-deleted-override: var(--solus-status-error);
  }
</style>

<CodeIntelPopover
  lookup={symbols.lookup}
  onNavigate={(path, line) => { void openFile(path, true, line); }}
  onClose={() => (symbols.lookup = null)}
/>
