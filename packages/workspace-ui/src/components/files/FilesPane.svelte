<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import { chatPreferences } from "../../lib/chat-preferences.svelte";
  import { FILE_TREE_ICONS } from "@solus/client-core/file-icons";
  import { isAbsoluteHostPath, joinHostPath, relativeHostPath } from "@solus/contracts/host-path";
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
  import { previewFilePaths, readPositionedFile } from "./lib/reading-position";
  import { markdownFindShortcuts } from "../artifact/lib/file-find";
  import FilesPreview from "./FilesPreview.svelte";
  import { setFilePreviewToolbar } from "./lib/file-preview-toolbar";
  import {
    initialMarkdownFileViewMode,
    isMarkdownFile,
    MARKDOWN_FILE_VIEW_OPTIONS,
    persistMarkdownFileViewMode,
    type MarkdownFileViewMode,
  } from "./lib/markdown-file";
  import {
    RENDERED_FILE_VIEW_OPTIONS,
    initialRenderedFileViewMode,
    persistRenderedFileViewMode,
    renderedFileKind,
    type RenderedFileViewMode,
  } from "./lib/rendered-file";
  import type { NonTextFile } from "./lib/non-text-file";
  import FilesPaneSkeleton from "./FilesPaneSkeleton.svelte";
  import CodeIntelPopover from "../code-intel/CodeIntelPopover.svelte";
  import { FileSymbols } from "./lib/file-symbols.svelte";
  import FilesTreeContextMenu from "./FilesTreeContextMenu.svelte";
  import { canSaveCheckoutFile, canSaveCheckoutSelection, saveCheckoutFile, saveCheckoutSelection } from "./lib/save-checkout-file";
  import { saveSelectionLabel, topLevelPaths } from "./lib/file-tree-selection";
  import { fileOpenPath, fileOpenRoute, openFileAction, showLocalFileCopy } from "./lib/file-open-actions";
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
  import { publishCopyTarget } from "../ui/lib/pane-copy-target.svelte";
  import * as Resizable from "../ui/resizable";
  import {
    paneBoundsPercent,
    percentToPixels,
    pixelsToPercent,
  } from "../../lib/resizablePane";
  import { comboHint } from "../../lib/keybindings/manifest";

  const treeHint = comboHint("files-pane.toggle-tree");

  interface Props {
    serverId: string;
    api: HostApi;
    ctx: IpcContext;
    cwd: string;
    positionScope: string;
    isDark: boolean;
    requestedFile?: { path?: string; line?: number };
    bordered?: boolean;
    previewActions?: Snippet<[string, number | undefined]>;
    onOpenInNewTab?: (path: string) => void;
    onClose: () => void;
  }

  let { serverId, api, ctx, cwd, positionScope, isDark, requestedFile, previewActions, bordered = true, onOpenInNewTab, onClose }: Props = $props();
  let fileToolbarActions = $state<Snippet>();
  setFilePreviewToolbar((actions) => {
    fileToolbarActions = actions;
    return () => { if (fileToolbarActions === actions) fileToolbarActions = undefined; };
  });

  const canWriteFiles = $derived(hosts.get(serverId)?.me.may("host.files.write") ?? true);

  const session = getWorkspaceContext();
  const openRoute = $derived(fileOpenRoute(serverId));
  const canSaveFile = $derived(canSaveCheckoutFile(serverId));
  const canSaveSelection = $derived(canSaveCheckoutSelection(serverId));
  let linkedDirectories = $state<string[]>([]);

  function isLinkedPath(path: string): boolean {
    return linkedDirectories.some((directory) => path.startsWith(directory) || path === directory.slice(0, -1));
  }

  function saveFile(path: string) {
    void saveCheckoutFile({ serverId, api, ctx, cwd, path });
  }

  function saveEntries(paths: string[]) {
    if (paths.length === 1 && !isFolderPath(paths[0])) saveFile(paths[0]);
    else void saveCheckoutSelection({ serverId, api, ctx, cwd: root || cwd, paths });
  }

  function saveSelectedAsWork() {
    if (!selectedPath || selectedContents === null) return;
    const content = markdownSurfaceRef?.currentContents() ?? selectedContents;
    void session.saveFileAsWork({ serverId, cwd: root || cwd, path: selectedPath }, content);
  }
  const isUnderStrip = underStrip();

  let treeCollapsed = $state(Boolean(requestedFile?.path));

  const TREE_MIN_WIDTH = 192;
  const TREE_MAX_WIDTH = 480;
  const EDITOR_MIN_WIDTH = 280;
  const TREE_WIDTH_KEY = "solus-files-tree-width";
  let panelWidth = $state(0);
  const stacked = $derived(isStackedPane(panelWidth));
  let preferredTreeWidth = $state(Number(localStorage.getItem(TREE_WIDTH_KEY)) || 256);
  let isResizing = false;
  let treePane: ReturnType<typeof Resizable.Pane> | undefined = $state();
  const treeMaxWidth = $derived(
    panelWidth > 0
      ? Math.max(
          TREE_MIN_WIDTH,
          Math.min(TREE_MAX_WIDTH, panelWidth - EDITOR_MIN_WIDTH),
        )
      : TREE_MAX_WIDTH,
  );
  const treeWidth = $derived(Math.min(treeMaxWidth, Math.max(TREE_MIN_WIDTH, preferredTreeWidth)));
  const treeBounds = $derived(
    paneBoundsPercent(panelWidth, TREE_MIN_WIDTH, treeMaxWidth),
  );
  const treeDefaultSize = $derived(
    panelWidth > 0 ? pixelsToPercent(treeWidth, panelWidth) : 32,
  );
  const treePaneSize = $derived(
    treeCollapsed ? 0 : stacked ? 35 : treeDefaultSize,
  );

  let loading = $state(false);
  let error = $state<string | null>(null);
  let root = $state("");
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
  let hasShownFile = $state(false);
  let selectedNonText = $state<NonTextFile | null>(null);
  let fileError = $state<string | null>(null);
  let saveState = $state<FileSaveState>("idle");
  let preview: FilesPreview | undefined = $state();
  let markdownSurfaceRef: MarkdownFileSurface | null = $state(null);
  let filePreviewRef: FilePreviewStream | null = $state(null);
  let markdownViewMode = $state<MarkdownFileViewMode>("rendered");
  let renderedContents = $state("");
  let renderedSourceMounted = $state(false);
  let renderedViewMode = $state<RenderedFileViewMode>("preview");
  let treeHost: HTMLDivElement | undefined = $state();
  let treeInstance: FileTree | null = $state(null);
  let renderedTreePaths: string[] | null = null;
  let pickedPath = $state<string | null>(null);
  /** The rows picked with a modifier key. Empty while the tree only highlights the open file. */
  let selectedEntries = $state.raw<string[]>([]);
  let extendsSelection = false;
  const entriesToSave = $derived(canSaveSelection && !treeCollapsed ? topLevelPaths(selectedEntries) : []);
  let folderPickedLast = $state(false);
  const newEntryDirectory = $derived(
    pickedPath ? creationDirectoryFor(pickedPath, isFolderPath(pickedPath)) : "",
  );
  publishCopyTarget(() => {
    const path = folderPickedLast && pickedPath ? pickedPath : selectedPath;
    if (!path) return { label: "Folder path", value: root || null };
    if (isAbsoluteHostPath(path)) return { label: "File path", value: path };
    if (!root) return { label: "File path", value: null };
    return isFolderPath(path)
      ? { label: "Folder path", value: joinHostPath(root, path.slice(0, -1)) }
      : { label: "File path", value: joinHostPath(root, path) };
  });
  let contextMenu = $state<{ x: number; y: number; path: string; isFolder: boolean } | null>(null);
  let closeTreeContextMenu: ((options?: { restoreFocus?: boolean }) => void) | null = null;
  const isSelectedMarkdown = $derived(
    selectedPath ? isMarkdownFile(selectedPath) : false,
  );
  const selectedRenderedKind = $derived(selectedPath ? renderedFileKind(selectedPath) : null);
  const hasFileActions = $derived(
    entriesToSave.length > 0
      || (saveState === "conflict" && !!selectedPath)
      || (!!selectedPath && canSaveFile && (selectedContents !== null || !!selectedNonText))
      || (selectedContents !== null && !selectedTruncated && !selectedPage)
      || isSelectedMarkdown
      || (!!selectedRenderedKind && !selectedTruncated && !selectedPage),
  );
  const showsRenderedPreview = $derived(
    !!selectedRenderedKind && renderedViewMode === "preview" && !selectedTruncated,
  );

  async function selectRenderedView(mode: RenderedFileViewMode) {
    if (mode === "preview") {
      const editor = filePreviewRef;
      await editor?.flushSave();
      if (editor !== filePreviewRef) return;
      renderedContents = editor?.getCurrentContents() ?? renderedContents;
    }
    if (mode === "source") renderedSourceMounted = true;
    renderedViewMode = mode;
    persistRenderedFileViewMode(mode);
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

  export async function flushSave() {
    await (markdownSurfaceRef ?? filePreviewRef)?.flushSave();
    return saveState === "idle" || saveState === "saved";
  }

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

  if (!previewActions) {
    useScope("files-pane");
    useKeybinding("files-pane.close", () => closePane());
    useKeybinding("files-pane.focus-search", () => treeInstance?.openSearch());
    useKeybinding("files-pane.next-file", () => moveSelection(1));
    useKeybinding("files-pane.prev-file", () => moveSelection(-1));
    useKeybinding("files-pane.toggle-tree", () => toggleTree());
    useKeybinding("files-pane.toggle-markdown", () => toggleMarkdownView());
  }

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
    const surface = markdownSurfaceRef;
    if (mode === markdownViewMode || !(await flushSave()) || surface !== markdownSurfaceRef) return;
    surface?.prepareModeChange(mode);
    markdownViewMode = mode;
    persistMarkdownFileViewMode(mode);
    requestAnimationFrame(() => surface?.focus());
  }

  function toggleMarkdownView() {
    if (!isSelectedMarkdown) return;
    void selectMarkdownView(markdownViewMode === "rendered" ? "source" : "rendered");
  }

  function persistTreeWidth() {
    localStorage.setItem(TREE_WIDTH_KEY, String(treeWidth));
  }

  function handleTreeLayout(layout: number[]) {
    if (stacked || layout.length !== 2 || panelWidth <= 0) return;
    const width = percentToPixels(layout[1], panelWidth);
    if (width < TREE_MIN_WIDTH) return;
    if (width === treeWidth) return;
    preferredTreeWidth = Math.min(width, treeMaxWidth);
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
        const previewPath = previewFilePaths.get(positionScope);
        selectedPath = (previewPath && result.files.includes(previewPath) ? previewPath : result.files[0]) ?? null;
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
    folderPickedLast = false;
    selectedLine = line;
    const scope = positionScope;
    if (!requestedFile?.path) previewFilePaths.set(scope, path);
    const positionKey = JSON.stringify([scope, relativeHostPath(cwd, path) ?? path]);
    selectedPositionKey = positionKey;
    markdownViewMode = initialMarkdownFileViewMode(path, line);
    renderedViewMode = initialRenderedFileViewMode(path, line);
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
      renderedContents = result.contents;
      renderedSourceMounted = renderedViewMode === "source";
      selectedReadOnly = result.isReadOnly;
      selectedTruncated = result.truncated === true;
      selectedPage = result.page ?? null;
      if (selectedPage?.index) markdownViewMode = "source";
      if (selectedTruncated) {
        markdownViewMode = "source";
        renderedViewMode = "source";
      }
    } else {
      fileError = result.error;
    }
    fileLoading = false;
    hasShownFile = true;
    if (focusEditor && result.ok && result.kind === "text") {
      await tick();
      requestAnimationFrame(() => {
        if (generation !== fileLoadGeneration) return;
        if (isMarkdownFile(path)) preview?.focusMarkdown();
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

  let isSyncingTreeSelection = false;

  function syncTreeSelection(path: string | null) {
    selectedEntries = [];
    if (!treeInstance) return;
    isSyncingTreeSelection = true;
    try {
      const current = treeInstance.getSelectedPaths();
      if (path === null) {
        for (const currentPath of current) treeInstance.getItem(currentPath)?.deselect();
        return;
      }
      for (let parent = parentDirectoryOf(path); parent; parent = parentDirectoryOf(parent.slice(0, -1))) {
        const directory = treeInstance.getItem(parent);
        if (directory && "expand" in directory) directory.expand();
      }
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
    treeInstance.startRenaming(placeholder);
  }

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
    const followed = selectedPath ? moved.find((entry) => entry.from === selectedPath) : undefined;
    if (followed) selectedPath = followed.to;
    if (pickedPath === source) pickedPath = destination;
    syncTreeSelection(selectedPath);
  }

  async function deleteEntry(path: string) {
    const isFolder = isFolderPath(path);
    if (!(await mutate({ op: "delete", path }))) return;
    treeInstance?.remove(path, isFolder ? { recursive: true } : undefined);
    const removed = selectedPath !== null
      && (selectedPath === path || (isFolder && selectedPath.startsWith(path)));
    if (pickedPath !== null && (pickedPath === path || pickedPath.startsWith(path))) {
      pickedPath = null;
    }
    removeTreePath(treePaths, path);
    removeTreePath(linkedDirectories, path);
    toasts.success(`Deleted ${entryDisplayName(path)}`);
    if (!removed) return syncTreeSelection(selectedPath);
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
    const close = closeTreeContextMenu;
    closeTreeContextMenu = null;
    close?.({ restoreFocus: false });
  }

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
        if (isSyncingTreeSelection) return;
        const next = selectedPaths[0] ?? null;
        const item = next ? tree.getItem(next) : null;
        const isDirectory = item?.isDirectory() === true;
        if (selectedPaths.length > 1 || (extendsSelection && isDirectory)) {
          selectedEntries = selectedPaths.map((path) => canonicalTreePath(path, tree.getItem(path)?.isDirectory() === true));
          return;
        }
        selectedEntries = [];
        if (next) {
          pickedPath = canonicalTreePath(next, isDirectory);
          folderPickedLast = isDirectory;
        }
        if (isDirectory) {
          item?.deselect();
          if (selectedPath) syncTreeSelection(selectedPath);
          return;
        }
        if (next && next !== selectedPath) void openFile(next, !extendsSelection);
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

  function unpickOnBackgroundClick(event: MouseEvent) {
    const onRow = event
      .composedPath()
      .some((node) => node instanceof HTMLElement && node.dataset.type === "item");
    if (onRow) return;
    pickedPath = null;
    const onControl = event
      .composedPath()
      .some((node) => node instanceof HTMLElement && node.matches("button, input"));
    if (!onControl && selectedEntries.length > 0) syncTreeSelection(selectedPath);
  }

  function noteSelectionModifier(event: MouseEvent | KeyboardEvent) {
    extendsSelection = event.shiftKey || event.metaKey || event.ctrlKey;
  }

  onMount(() => {
    return () => {
      treeInstance?.cleanUp();
      treeInstance = null;
    };
  });

  $effect(() => {
    const host = treeHost;
    if (!host) return;
    host.addEventListener("click", unpickOnBackgroundClick);
    host.addEventListener("click", noteSelectionModifier, true);
    host.addEventListener("keydown", noteSelectionModifier, true);
    return () => {
      host.removeEventListener("click", unpickOnBackgroundClick);
      host.removeEventListener("click", noteSelectionModifier, true);
      host.removeEventListener("keydown", noteSelectionModifier, true);
    };
  });

  $effect(() => {
    const targetApi = api;
    const targetCwd = cwd;
    if (previewActions || !targetApi || !targetCwd) return;
    untrack(() => {
      closeContextMenu();
      root = "";
      linkedDirectories = [];
      selectedPath = null;
      selectedContents = null;
      selectedEntries = [];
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
    if (renderedTreePaths !== treePaths) {
      renderedTreePaths = treePaths;
      treeInstance.resetPaths(treePaths);
    }
  });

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

<div
  class={`flex h-full min-h-0 min-w-0 flex-col bg-(--solus-container-bg) ${previewActions || isUnderStrip() ? "" : "pointer-fine:[--solus-pane-chrome-inset:4.625rem]"} ${bordered ? "border-l border-(--solus-container-border)" : ""}`}
  use:markdownFindShortcuts={() => preview}
  bind:clientWidth={panelWidth}
>
  <div
    data-file-preview-header
    class:workspace-titlebar={!previewActions}
    class="@container/file-toolbar flex h-(--solus-chrome-row-h) shrink-0 items-center gap-2 pr-[max(0.75rem,var(--solus-pane-chrome-inset,0px))] pl-[max(0.75rem,var(--solus-chrome-lead-inset,0px))]"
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
        <FolderIcon size={13} class="shrink-0 text-(--solus-text-tertiary)" />
        <div class="min-w-0 truncate text-sm text-(--solus-text-primary)">
          Files
        </div>
      {/if}
    </div>
    {@render fileToolbarActions?.()}
    {#if hasFileActions}
      <div role="group" aria-label="Open file actions" class={PAGE_PILL_GROUP}>
        {#if saveState === "conflict" && selectedPath}
          {@const path = selectedPath}
          {@render treeAction("Reload file", () => void openFile(path), refreshIcon)}
        {/if}
        {#snippet downloadIcon()}<DownloadIcon strokeWidth={1.5} class="size-4" />{/snippet}
        {#if entriesToSave.length > 0}
          {@const label = saveSelectionLabel(entriesToSave)}
          <Button
            variant="ghost"
            size="sm"
            class="{PAGE_PILL_ICON_BTN} cursor-pointer"
            aria-label={label}
            title={label}
            onclick={() => saveEntries(entriesToSave)}
          >
            {@render downloadIcon()}
            <span class="@max-[30rem]/pane:hidden">{label}</span>
            <span class="hidden tabular-nums @max-[30rem]/pane:inline">{entriesToSave.length}</span>
          </Button>
        {:else if selectedPath && canSaveFile && (selectedContents !== null || selectedNonText)}
          {@const path = selectedPath}
          {@render treeAction("Save file", () => saveFile(path), downloadIcon)}
        {/if}
        {#if selectedContents !== null && !selectedTruncated && !selectedPage}
          {#snippet copyIcon()}<CopyIcon strokeWidth={1.5} class="size-4" />{/snippet}
          {@render treeAction("Copy contents", copyContents, copyIcon)}
        {/if}
        {#if isSelectedMarkdown}
          {#if selectedContents !== null && !selectedTruncated && !selectedPage}
            {@render treeAction("Save as work", saveSelectedAsWork, saveAsWorkIcon)}
          {/if}
          <FileViewSelect
            keepTriggerFocus
            options={MARKDOWN_FILE_VIEW_OPTIONS}
            value={markdownViewMode}
            onSelect={selectMarkdownView}
            ariaLabel="Markdown file view"
          />
        {:else if selectedRenderedKind && !selectedTruncated && !selectedPage}
          <FileViewSelect
            options={RENDERED_FILE_VIEW_OPTIONS}
            value={renderedViewMode}
            onSelect={selectRenderedView}
            ariaLabel={{ html: "HTML file view", notebook: "Notebook view", table: "Table view" }[selectedRenderedKind]}
          />
        {/if}
      </div>
    {/if}
    {#if previewActions}
      {@render previewActions(selectedPath ?? requestedFile?.path ?? "", selectedLine)}
    {:else}
      <div role="group" aria-label="File actions" class={PAGE_PILL_GROUP}>
        {#if !treeCollapsed}
          {#if canWriteFiles && !isLinkedPath(newEntryDirectory)}
            {@render treeAction("New file", () => void startCreate(newEntryDirectory, "file"), newFileIcon)}
            {@render treeAction("New folder", () => void startCreate(newEntryDirectory, "folder"), newFolderIcon)}
          {/if}
          {@render treeAction("Refresh files", () => void loadFiles(), refreshIcon)}
        {/if}
        {@render treeAction(treeCollapsed ? "Show file tree" : "Hide file tree", toggleTree, fileTreeIcon, treeHint, !treeCollapsed)}
      </div>
    {/if}
  </div>

  <Resizable.PaneGroup
    direction={stacked ? "vertical" : "horizontal"}
    keyboardResizeBy={2}
    class="min-h-0 flex-1"
    onLayoutChange={handleTreeLayout}
  >
    <Resizable.Pane order={1} minSize={stacked ? 45 : 0}>
      <FilesPreview
        bind:this={preview}
        {api} {ctx} cwd={root || cwd} {serverId} {isDark}
        showSkeleton={(loading && treePaths.length === 0) || (fileLoading && !hasShownFile)}
        {fileLoading} {fileError}
        {selectedPath} {selectedNonText} {selectedContents} {selectedPage} {selectedPositionKey} {selectedLine} {revealEpoch}
        {isSelectedMarkdown} {markdownViewMode} renderedKind={selectedRenderedKind} {renderedViewMode} {renderedSourceMounted} {showsRenderedPreview}
        {renderedContents} isReadOnly={selectedReadOnly || selectedTruncated || !canWriteFiles} {symbols}
        readPage={(path, index, revision) => api.readProjectFile(ctx, { path, cwd, textPage: { index, revision } })}
        reload={(path) => void openFile(path)}
        onSaveStateChange={(state) => { saveState = state; }}
        onContentsChange={(contents) => { renderedContents = contents; }}
        bind:markdownSurfaceRef
        bind:filePreviewRef
      />
    </Resizable.Pane>

    {#if !previewActions}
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
                <WarningCircleIcon size={14} class="mt-0.5 shrink-0" />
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
    {/if}
  </Resizable.PaneGroup>
</div>

{#if contextMenu}
  {@const target = contextMenu}
  {@const isLinked = isLinkedPath(target.path)}
  {@const isSelection = entriesToSave.length > 0 && selectedEntries.length > 1 && selectedEntries.includes(target.path)}
  {@const savePaths = isSelection ? entriesToSave : [target.path]}
  {@const canSaveTarget = isSelection || (target.isFolder ? canSaveSelection : canSaveFile)}
  {@const absolutePath = !isSelection && !isLinked && openRoute ? fileOpenPath(openRoute, root || cwd, target.path, target.isFolder) : null}
  {@const copyPath = !isSelection && root ? joinHostPath(root, target.isFolder ? target.path.slice(0, -1) : target.path) : null}
  {@const openInNewTab = onOpenInNewTab && !isSelection && !target.isFolder ? () => onOpenInNewTab(target.path) : undefined}
  {#if canWriteFiles || absolutePath || copyPath || openInNewTab || canSaveTarget}
    <FilesTreeContextMenu
      x={target.x}
      y={target.y}
      name={entryDisplayName(target.path)}
      {openRoute}
      {absolutePath}
      {copyPath}
      isFolder={target.isFolder}
      onCopyFile={canSaveFile && !isSelection && !target.isFolder && !!localApi.showLocalFileCopy && chatPreferences.copyFile.enabled
        ? () => void showLocalFileCopy("clipboard", { serverId, api, ctx, cwd: root || cwd }, target.path)
        : undefined}
      saveLabel={saveSelectionLabel(savePaths)}
      onSave={canSaveTarget ? () => saveEntries(savePaths) : undefined}
      canWrite={canWriteFiles && !isSelection && !isLinked}
      onOpen={(action) => void openFileAction(action, {
        serverId, api, ctx, cwd: root || cwd, path: target.path, isFolder: target.isFolder,
        fallbackTerminalId: session.settings.fallbackTerminal ?? undefined,
      })}
      onOpenInNewTab={openInNewTab}
      onCreate={(kind) => void startCreate(creationDirectoryFor(target.path, target.isFolder), kind)}
      onRename={() => treeInstance?.startRenaming(target.path)}
      onDelete={() => void deleteEntry(target.path)}
      onClose={closeContextMenu}
    />
  {/if}
{/if}

<style>
  .files-tree {
    --trees-bg-override: transparent;
    --trees-fg-override: var(--solus-text-secondary);
    --trees-fg-muted-override: var(--solus-text-tertiary);
    --trees-bg-muted-override: var(--wash-2);
    --trees-accent-override: var(--solus-accent);
    --trees-border-color-override: var(--solus-container-border);
    --trees-selected-fg-override: var(--solus-text-primary);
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
  }
</style>

<CodeIntelPopover
  lookup={symbols.lookup}
  onNavigate={(path, line) => { void openFile(path, true, line); }}
  onClose={() => (symbols.lookup = null)}
/>
