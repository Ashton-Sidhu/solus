<script lang="ts">
  import { appendSourceQuote, type SourceRange } from "@solus/client-core/source-excerpt";
  import { isAbsoluteHostPath, joinHostPath } from "@solus/contracts/host-path";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { quoteButton, selectedReadOnlyLines, selectedSourceLines } from "../files/lib/quote-selection";
  import { Button } from "../ui/button";
  import { mount, onMount, tick, unmount, untrack } from "svelte";
  import { rememberReadingPosition } from "../files/lib/reading-position";
  import {
    File as PierreFile,
    type FileContents,
    type FileOptions,
    type LineAnnotation,
    type SelectedLineRange,
  } from "@pierre/diffs";
  import { Editor } from "@pierre/diffs/edit";
  import type { DiffComment, IpcContext } from "@solus/contracts/types";
  import { uuid } from "@solus/contracts/uuid";
  import type { HostApi } from "@solus/client-core/host-api";
  import { DIFFS_THEME_CSS } from "../../lib/diffTheme";
  import {
    getDiffThemeName,
    onDiffWorkerPoolReady,
    setDiffWorkerPoolTheme,
  } from "../../lib/diff-worker-pool";
  import { getSessionRecords, getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import {
    addDiffComment,
    removeDiffComment,
    restoreDiffComment,
    setDiffCommentDraft,
    updateDiffComment,
    updateDiffCommentDraftValue,
  } from "../../lib/diff-comments";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import { CommentComposer } from "../ui/comment-composer";
  import DiffInlineComment from "../diff/DiffInlineComment.svelte";
  import DiffActionBar from "../diff/DiffActionBar.svelte";
  import { InlineCommentDraft } from "../diff/diff-comment-draft.store.svelte";
  import {
    fileContentVersion,
    isolateFileCommentEvents,
    rangeFromRemappedAnchor,
    selectedTextForFileRange,
  } from "./lib/file-comments";
  import {
    fileFindPosition,
    isFileFindShortcut,
    preserveFileFindNavigationFocus,
    shouldRestoreFileEditorFocus,
  } from "./lib/file-find";
  import {
    attachCodeSymbolGesture,
    CODE_SYMBOL_HOVER_CSS,
    type CodeSymbolHit,
  } from "../code-intel/lib/hit-test";
  import type { CodeSymbolAvailability } from "../code-intel/lib/symbol-card";

  export type FileSaveState =
    | "idle"
    | "dirty"
    | "saving"
    | "saved"
    | "error"
    | "conflict";

  const FILE_NATIVE_HIGHLIGHT_CSS = `
    :host {
      --diffs-bg-selection-override: AccentColor;
      --diffs-bg-selection-number-override: AccentColor;
      --diffs-selection-number-fg: AccentColor;
    }
    [data-content],
    [data-line] {
      cursor: text;
    }
    [data-solus-linked-line] {
      --diffs-line-bg: color-mix(in srgb, Highlight 40%, transparent) !important;
      background-color: color-mix(in srgb, Highlight 40%, transparent) !important;
    }
    [data-column-number][data-solus-linked-line] {
      color: AccentColor !important;
      box-shadow: inset 2px 0 AccentColor;
    }
  `;

  const FILE_EDITOR_FIND_CSS = `
    :host {
      --diffs-editor-match-bg: var(--solus-diff-find-active-bg);
      --diffs-editor-match-highlight-bg: var(--solus-diff-find-bg);
    }
    [data-solus-quote] {
      background: var(--solus-popover-bg);
      color: var(--solus-text-primary);
      border: 1px solid var(--solus-popover-border);
      box-shadow: var(--solus-popover-shadow);
      border-radius: 0.5rem;
      padding: 0.375rem 0.75rem;
      font: 500 14px var(--solus-font-family);
      cursor: pointer;
    }
    [data-solus-quote]:hover {
      color: var(--solus-accent);
    }
    [data-search-panel] {
      position: fixed;
      top: var(--solus-file-find-top, 8px);
      right: auto;
      left: var(--solus-file-find-left, 0);
      width: var(--solus-file-find-width, 100%);
    }
    [data-search-panel] [data-editor-widget] {
      width: min(22rem, calc(100% - 1.5rem));
      min-width: 0;
      margin-inline: auto 0.75rem;
      padding: 0.375rem;
      border: 0.0625rem solid var(--solus-popover-border);
      border-radius: 1rem;
      background: var(--solus-popover-bg);
      box-shadow: var(--solus-popover-shadow);
      backdrop-filter: blur(1.25rem) saturate(1.1);
      -webkit-backdrop-filter: blur(1.25rem) saturate(1.1);
    }
    [data-search-grid],
    [data-search-grid][data-mode="find"] {
      grid-template-columns: minmax(0, 1fr) auto auto auto;
      grid-template-areas: "find matches nav close";
      gap: 0.1875rem;
    }
    [data-search-grid][data-mode="replace"] {
      grid-template-columns: minmax(0, 1fr) auto auto auto;
      grid-template-areas:
        "find matches nav close"
        "replace actions actions actions";
      gap: 0.25rem 0.1875rem;
    }
    [data-search-grid] [data-input-box] {
      width: auto;
      min-width: 0;
    }
    [data-input-box] input {
      height: 1.625rem;
      color: var(--solus-text-primary);
      caret-color: AccentColor;
      background: var(--solus-surface-hover);
      border: 0;
      border-radius: 0.375rem;
      padding-inline: 0.5rem;
      font-size: var(--text-xs);
      line-height: 1.625rem;
      box-shadow: none;
    }
    [data-input-box] input::selection {
      background-color: Highlight;
      color: HighlightText;
    }
    [data-input-box] input:focus-visible {
      outline: 0.0625rem solid var(--solus-accent-border);
    }
    [data-input-box][data-find] input {
      padding-inline-end: 4.5rem;
    }
    [data-matches] {
      min-width: 3.25rem;
      padding-inline: 0.25rem;
      color: var(--solus-text-tertiary);
      text-align: right;
      font-size: var(--text-xs);
      font-weight: 400;
      font-variant-numeric: tabular-nums;
      line-height: 1.5rem;
    }
    [data-search-icon] {
      --diffs-search-icon-size: 1.5rem;
      color: var(--solus-text-tertiary);
      border-radius: 0.375rem;
      transition:
        scale var(--duration-quick) var(--ease-premium),
        background var(--duration-quick) var(--ease-premium),
        color var(--duration-quick) var(--ease-premium);
    }
    [data-search-icon]:not(:disabled):hover {
      color: var(--solus-text-primary);
      background: var(--solus-surface-hover);
    }
    [data-search-icon]:not(:disabled):active {
      scale: 0.96;
    }
    [data-search-icon][aria-pressed="true"] {
      color: var(--solus-accent);
      background: var(--solus-accent-light);
    }
    [data-search-icon]:focus-visible {
      outline: 0.125rem solid var(--solus-accent-border);
      outline-offset: 0.0625rem;
    }
    [data-search-close] {
      --diffs-search-icon-size: 1.5rem;
      grid-area: close;
      position: static;
      color: var(--solus-text-tertiary);
      background: transparent;
      transform: none;
    }
    [data-search-close]:not(:disabled):hover {
      color: var(--solus-text-primary);
      background: var(--solus-surface-hover);
    }
    @media (prefers-reduced-motion: reduce) {
      [data-search-icon] {
        transition: none;
      }
    }
  `;

  function installFileEditorFindStyles() {
    const fileElement = rootEl?.firstElementChild;
    const shadowRoot = fileElement?.shadowRoot;
    if (!shadowRoot) return;
    let style = shadowRoot.querySelector<HTMLStyleElement>(
      "style[data-solus-file-find-css]",
    );
    if (!style) {
      style = document.createElement("style");
      style.dataset.solusFileFindCss = "";
      shadowRoot.append(style);
    }
    style.textContent = FILE_EDITOR_FIND_CSS;
    syncFileEditorFindPosition();
    watchFileFindFocus(shadowRoot);
  }

  function watchFileFindFocus(shadowRoot: ShadowRoot) {
    fileFindPanelObserver?.disconnect();
    let wasFindOpen = !!shadowRoot.querySelector("[data-search-panel]");
    fileFindPanelObserver = new MutationObserver(() => {
      const isFindOpen = !!shadowRoot.querySelector("[data-search-panel]");
      if (!wasFindOpen && isFindOpen) {
        requestAnimationFrame(() => {
          const input = shadowRoot.querySelector<HTMLInputElement>("[data-search]");
          input?.focus({ preventScroll: true });
          input?.select();
        });
      } else if (shouldRestoreFileEditorFocus(wasFindOpen, isFindOpen)) {
        requestAnimationFrame(() => {
          if (rootEl?.isConnected) editor?.focus({ preventScroll: true });
        });
      }
      wasFindOpen = isFindOpen;
    });
    fileFindPanelObserver.observe(shadowRoot, { childList: true, subtree: true });
  }

  function syncFileEditorFindPosition() {
    const fileElement = rootEl?.firstElementChild;
    const paneElement = rootEl?.closest<HTMLElement>("[data-file-editor-pane]");
    if (!(fileElement instanceof HTMLElement) || !paneElement) return;
    const position = fileFindPosition(paneElement.getBoundingClientRect());
    fileElement.style.setProperty("--solus-file-find-top", `${position.top}px`);
    fileElement.style.setProperty("--solus-file-find-left", `${position.left}px`);
    fileElement.style.setProperty("--solus-file-find-width", `${position.width}px`);
  }

  // Pierre consumes Escape even when there's no selection or search to dismiss.
  function allowDialogEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.isComposing || !editor) return;
    const file = rootEl?.firstElementChild;
    if (event.target !== file || !file?.closest("dialog") || file.shadowRoot?.querySelector("[data-search-panel]")) return;
    const selections = editor.getViewState().selections ?? [];
    if (selections.length > 1) return;
    const range = selections[0];
    if (range && (range.start.line !== range.end.line || range.start.character !== range.end.character)) return;
    event.stopPropagation();
  }

  function isolateFileFindEvents(event: KeyboardEvent) {
    if (isFileFindShortcut(event)) {
      event.stopPropagation();
      return;
    }
    const findPanel = event
      .composedPath()
      .find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement && target.dataset.searchPanel !== undefined,
      );
    if (event.key !== "Escape" || !findPanel) return;
    event.preventDefault();
    event.stopPropagation();
    if (findPanel.isConnected) {
      findPanel.querySelector<HTMLButtonElement>("[data-search-close]")?.click();
    }
  }

  interface Props {
    api: HostApi;
    ctx: IpcContext;
    cwd: string;
    filePath: string;
    displayPath: string;
    positionKey?: string;
    contents: string;
    isDark: boolean;
    isReadOnly?: boolean;
    line?: number;
    onSaveStateChange?: (state: FileSaveState) => void;
    onContentsChange?: (contents: string) => void;
    onContentsSaved?: (contents: string) => void;
    onSymbolHit?: (hit: CodeSymbolHit) => void;
    symbolAvailability?: (hit: CodeSymbolHit) => Promise<CodeSymbolAvailability>;
  }

  let {
    api,
    ctx,
    cwd,
    filePath,
    displayPath,
    positionKey,
    contents,
    isDark,
    isReadOnly = false,
    line,
    onSaveStateChange,
    onContentsChange,
    onContentsSaved,
    onSymbolHit,
    symbolAvailability,
  }: Props = $props();

  interface SaveTarget {
    api: HostApi;
    ctx: IpcContext;
    path: string;
    cwd: string;
    name: string;
  }

  type AnnotationMeta =
    | { kind: "comment"; comment: DiffComment; lineSpan: number }
    | { kind: "draft"; lineSpan: number };

  const workspace = getWorkspaceContext();
  const sessions = getSessionRecords();
  const targetSessionId = $derived(ctx.session.sessionId);
  const targetTabId = $derived(workspace.tabIdForSession(targetSessionId) ?? "");
  const targetSession = $derived(sessions.byId[targetSessionId]);
  const canQuote = $derived(!!targetTabId && !!targetSession && !targetSession.readOnlyReason && workspace.apiFor(targetTabId) === api);
  const commentPath = $derived(displayPath || filePath);
  const comments = $derived<DiffComment[]>(targetSession?.diffComments ?? []);
  const fileComments = $derived(
    comments.filter((comment) => comment.filePath === commentPath),
  );
  const annotationVersion = $derived(
    fileComments
      .map(
        (comment) =>
          `${comment.id}:${comment.startLine}:${comment.endLine}:${comment.comment}`,
      )
      .join("|"),
  );
  const draft = new InlineCommentDraft();

  let readingPosition: ReturnType<typeof rememberReadingPosition> | undefined;
  let rootEl: HTMLDivElement | null = $state(null);
  let draftFormWrapper: HTMLDivElement | null = $state(null);
  let draftForm: ReturnType<typeof CommentComposer> | null = $state(null);
  let fileInstance: PierreFile<AnnotationMeta> | null = null;
  let editor: Editor<"file", AnnotationMeta> | null = null;
  let detachEditor: (() => void) | null = null;
  let fileFindPanelObserver: MutationObserver | null = null;
  let mountedComments: ReturnType<typeof mount>[] = [];
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSavedContents = "";
  let latestContents = "";
  let saving: Promise<void> | undefined;
  let disposed = false;
  let linkedLineRequestKey = "";
  let linkedLineDismissed = false;
  let shouldFocusWhenReady = false;
  let renderedCommentPath = untrack(() => displayPath || filePath);

  useScope("file-editor");
  useKeybinding("file-editor.save", () => {
    if (isReadOnly) return;
    void flushSave();
  });

  function setSaveState(state: FileSaveState) {
    // The pane can show another file while the last save of this one ends.
    if (!disposed) onSaveStateChange?.(state);
  }

  function syncContainerBackground() {
    const container = rootEl?.firstElementChild;
    if (container instanceof HTMLElement) {
      container.style.backgroundColor = "var(--solus-container-bg)";
    }
  }

  function buildOptions(): FileOptions<AnnotationMeta, undefined> {
    return {
      theme: getDiffThemeName(isDark),
      themeType: isDark ? "dark" : "light",
      useTokenTransformer: true,
      lineHoverHighlight: "disabled",
      overflow: "wrap",
      disableFileHeader: true,
      disableErrorHandling: true,
      enableGutterUtility: true,
      enableLineSelection: true,
      unsafeCSS: `${DIFFS_THEME_CSS}\n${FILE_NATIVE_HIGHLIGHT_CSS}\n${CODE_SYMBOL_HOVER_CSS}`,
      onPostRender: (_container, _instance, phase) => {
        if (phase !== "unmount") requestAnimationFrame(() => {
          readingPosition?.restore();
          markLinkedLine();
        });
      },
      renderAnnotation: (annotation) => {
        if (annotation.metadata.kind === "draft") {
          return draftFormWrapper ?? document.createElement("div");
        }
        const target = document.createElement("div");
        const instance = mount(DiffInlineComment, {
          target,
          props: {
            comment: annotation.metadata.comment,
            onEdit: editComment,
            onDelete: deleteComment,
          },
        });
        mountedComments.push(instance);
        return target;
      },
      onGutterUtilityClick: openDraftForRange,
      onLineSelected: (range) => {
        if (range) openDraftForRange(range);
      },
    };
  }

  function buildAnnotations(): LineAnnotation<AnnotationMeta>[] {
    const annotations: LineAnnotation<AnnotationMeta>[] = fileComments
      .filter((comment) => comment.id !== draft.editingCommentId)
      .map((comment) => ({
        lineNumber: comment.endLine,
        metadata: {
          kind: "comment" as const,
          comment,
          lineSpan: comment.endLine - comment.startLine,
        },
      }));
    if (draft.filePath === commentPath && draft.range) {
      annotations.push({
        lineNumber: draft.range.endLine,
        metadata: {
          kind: "draft",
          lineSpan: draft.range.endLine - draft.range.startLine,
        },
      });
    }
    return annotations;
  }

  function unmountComments() {
    mountedComments.forEach((instance) => unmount(instance));
    mountedComments = [];
  }

  function syncAnnotations() {
    if (!fileInstance) return;
    unmountComments();
    fileInstance.render({
      file: buildFile(),
      lineAnnotations: buildAnnotations(),
      forceRender: true,
    });
    syncContainerBackground();
    if (draft.range) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => draftForm?.focusInput());
      });
    }
  }

  function persistDraft() {
    if (!draft.filePath || !draft.range) {
      setDiffCommentDraft(targetSession, null);
      return;
    }
    setDiffCommentDraft(targetSession, {
      filePath: draft.filePath,
      startLine: draft.range.startLine,
      endLine: draft.range.endLine,
      side: "new",
      editingCommentId: draft.editingCommentId,
      value: draft.value,
    });
  }

  let readOnlySelection = $state<SourceRange | null>(null);
  function readSelection() {
    const root = rootEl?.firstElementChild?.shadowRoot;
    readOnlySelection = root && canQuote ? selectedReadOnlyLines(root) : null;
  }

  function quoteLines(range: SourceRange) {
    const tabId = targetTabId;
    const owner = workspace.sessionFor(tabId);
    if (!canQuote || !owner || owner !== targetSession) {
      toasts.error("Reopen the file from its conversation.");
      return;
    }
    const path = isAbsoluteHostPath(filePath) ? filePath : joinHostPath(cwd, filePath);
    const next = appendSourceQuote(owner.prompt.text, path, latestContents, range);
    if (next === owner.prompt.text) {
      toasts.error("Select the lines again.");
      return;
    }
    owner.prompt.text = next;
    readOnlySelection = null;
    if (draft.range && !draft.value && !draft.editingCommentId) resetDraft();
    workspace.selectTab(tabId);
    void tick().then(() => requestInputFocus({ tabId }));
  }

  function openDraftForRange(range: SelectedLineRange) {
    const startLine = Math.min(range.start, range.end);
    const endLine = Math.max(range.start, range.end);
    const keepsValue =
      draft.filePath === commentPath && draft.editingCommentId === null;
    draft.filePath = commentPath;
    draft.range = { startLine, endLine, side: "new" };
    if (!keepsValue) {
      draft.editingCommentId = null;
      draft.value = "";
    }
    persistDraft();
  }

  function resetDraft() {
    draft.clear();
    setDiffCommentDraft(targetSession, null);
    fileInstance?.setSelectedLines(null);
  }

  function saveComment(commentText: string) {
    if (!draft.range || !draft.filePath) return;
    if (draft.editingCommentId) {
      updateDiffComment(targetSession, draft.editingCommentId, commentText);
      resetDraft();
      editor?.focus();
      return;
    }
    addDiffComment(targetSession, {
      id: uuid(),
      filePath: draft.filePath,
      startLine: draft.range.startLine,
      endLine: draft.range.endLine,
      side: "new",
      selectedCode: selectedTextForFileRange(latestContents, draft.range),
      comment: commentText,
      createdAt: Date.now(),
    });
    resetDraft();
    editor?.focus();
  }

  function editComment(comment: DiffComment) {
    draft.filePath = comment.filePath;
    draft.range = {
      startLine: comment.startLine,
      endLine: comment.endLine,
      side: "new",
    };
    draft.editingCommentId = comment.id;
    draft.value = comment.comment;
    persistDraft();
    fileInstance?.setSelectedLines({
      start: comment.startLine,
      end: comment.endLine,
    });
  }

  function deleteComment(commentId: string) {
    const index = comments.findIndex((comment) => comment.id === commentId);
    const comment = comments[index];
    if (!comment) return;
    if (draft.editingCommentId === commentId) resetDraft();
    removeDiffComment(targetSession, commentId);
    toasts.undo("Comment removed", () => {
      restoreDiffComment(targetSession, comment, index);
    });
  }

  function savePendingDraft() {
    const value = draft.value.trim();
    if (value) saveComment(value);
  }

  function updateDraftValue(value: string) {
    draft.value = value;
    updateDiffCommentDraftValue(targetSession, value);
  }

  function applyRemappedAnnotations(
    nextContents: string,
    annotations: LineAnnotation<AnnotationMeta>[] | undefined,
  ) {
    for (const annotation of annotations ?? []) {
      const range = rangeFromRemappedAnchor(
        annotation.lineNumber,
        annotation.metadata.lineSpan,
      );
      if (annotation.metadata.kind === "draft") {
        if (!draft.range) continue;
        draft.range = { ...range, side: "new" };
        persistDraft();
        continue;
      }
      const comment = annotation.metadata.comment;
      comment.startLine = range.startLine;
      comment.endLine = range.endLine;
      comment.selectedCode = selectedTextForFileRange(nextContents, range);
    }
  }

  function buildFile(value = latestContents): FileContents {
    return {
      name: displayPath || filePath,
      contents: value,
      cacheKey: `${filePath}:${fileContentVersion(value)}`,
    };
  }

  function syncLinkedLineRequest() {
    const nextKey = line ? `${filePath}:${line}` : "";
    if (nextKey === linkedLineRequestKey) return;
    linkedLineRequestKey = nextKey;
    linkedLineDismissed = false;
  }

  function clearLinkedLineMarker(shadowRoot: ShadowRoot) {
    for (const element of shadowRoot.querySelectorAll("[data-solus-linked-line]")) {
      element.removeAttribute("data-solus-linked-line");
    }
  }

  function markLinkedLine(): Element | null {
    syncLinkedLineRequest();
    const shadowRoot = rootEl?.firstElementChild?.shadowRoot;
    if (!shadowRoot) return null;

    clearLinkedLineMarker(shadowRoot);
    if (!line || linkedLineDismissed) return null;

    const lineElement = shadowRoot.querySelector(`[data-line="${line}"]`);
    const gutterElement = shadowRoot.querySelector(`[data-column-number="${line}"]`);
    lineElement?.setAttribute("data-solus-linked-line", "");
    gutterElement?.setAttribute("data-solus-linked-line", "");
    return lineElement;
  }

  function dismissLinkedLine() {
    syncLinkedLineRequest();
    linkedLineDismissed = true;
    const shadowRoot = rootEl?.firstElementChild?.shadowRoot;
    if (shadowRoot) clearLinkedLineMarker(shadowRoot);
  }

  function revealLinkedLine() {
    if (!line || !rootEl) {
      markLinkedLine();
      return;
    }
    requestAnimationFrame(() => {
      const lineElement = markLinkedLine();
      lineElement?.scrollIntoView({ block: "center" });
    });
  }

  export async function flushSave() {
    if (isReadOnly) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    // The props can name the next file once a running save ends.
    const target: SaveTarget = { api, ctx, path: filePath, cwd, name: displayPath || filePath };
    while (saving) await saving;
    if (latestContents === lastSavedContents) {
      setSaveState("saved");
      return;
    }
    saving = saveContents(target, latestContents).catch(() => {
      setSaveState("error");
      toasts.error("Save failed", { description: target.name });
    }).finally(() => {
      saving = undefined;
    });
    await saving;
  }

  async function saveContents(target: SaveTarget, contentsToSave: string) {
    setSaveState("saving");
    const result = await target.api.writeFile(target.ctx, {
      path: target.path,
      cwd: target.cwd,
      contents: contentsToSave,
      expectedContents: lastSavedContents,
    });
    if (result.ok) {
      lastSavedContents = contentsToSave;
      setSaveState(latestContents === contentsToSave ? "saved" : "dirty");
      onContentsSaved?.(contentsToSave);
    } else if (result.conflict) {
      setSaveState("conflict");
      toasts.error("File changed on disk", {
        description: `${target.name} — Reload before saving.`,
      });
    } else {
      setSaveState("error");
      toasts.error("Save failed", {
        description: `${target.name} — ${result.error}`,
      });
    }
  }

  export function getCurrentContents(): string {
    return latestContents;
  }

  export function focus() {
    if (editor) {
      editor.focus({ lineNumber: line ?? "first-visible", preventScroll: true });
      return;
    }
    shouldFocusWhenReady = true;
  }

  function scheduleSave(nextContents: string) {
    if (isReadOnly) return;
    latestContents = nextContents;
    onContentsChange?.(nextContents);
    setSaveState("dirty");
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void flushSave();
    }, 500);
  }

  onMount(() => {
    if (!rootEl) return;
    const position = positionKey;
    if (position) readingPosition = rememberReadingPosition(rootEl, position, line !== undefined);
    const visibilityObserver = readingPosition ? new ResizeObserver(() => readingPosition?.restore()) : null;
    visibilityObserver?.observe(rootEl);
    if (isReadOnly) document.addEventListener("selectionchange", readSelection);
    rootEl.addEventListener("pointerdown", dismissLinkedLine);
    rootEl.addEventListener("mousedown", preserveFileFindNavigationFocus);
    rootEl.addEventListener("keydown", allowDialogEscape, true);
    rootEl.addEventListener("keydown", isolateFileFindEvents);
    const paneElement = rootEl.closest<HTMLElement>("[data-file-editor-pane]");
    const findPositionObserver = paneElement
      ? new ResizeObserver(syncFileEditorFindPosition)
      : null;
    if (paneElement) findPositionObserver?.observe(paneElement);
    window.addEventListener("resize", syncFileEditorFindPosition);
    requestAnimationFrame(syncFileEditorFindPosition);
    const stopCommentFormEvents = draftFormWrapper
      ? isolateFileCommentEvents(draftFormWrapper)
      : () => {};
    const detachSymbolGesture = onSymbolHit && symbolAvailability
      ? attachCodeSymbolGesture(rootEl, { onHit: onSymbolHit, availability: symbolAvailability })
      : () => {};

    const unsubscribe = onDiffWorkerPoolReady(() => {
      if (disposed || !rootEl || fileInstance) return;
      void setDiffWorkerPoolTheme(isDark).then(() => {
        if (disposed || !rootEl || fileInstance) return;
        const persistedDraft = targetSession?.diffCommentDraft;
        if (persistedDraft?.filePath === commentPath) {
          draft.filePath = persistedDraft.filePath;
          draft.range = {
            startLine: persistedDraft.startLine,
            endLine: persistedDraft.endLine,
            side: "new",
          };
          draft.editingCommentId = persistedDraft.editingCommentId;
          draft.value = persistedDraft.value;
        }
        fileInstance = new PierreFile<AnnotationMeta>(buildOptions());
        fileInstance.render({
          file: buildFile(contents),
          containerWrapper: rootEl,
          lineAnnotations: buildAnnotations(),
        });
        if (!isReadOnly) {
          editor = new Editor<"file", AnnotationMeta>("file", {
            onAttach: installFileEditorFindStyles,
            enabledSelectionAction: canQuote,
            renderSelectionAction: (action) => quoteButton(() => {
              const range = selectedSourceLines(action.selection);
              action.close();
              quoteLines(range);
            }),
            onChange: ({ file, lineAnnotations }) => {
              scheduleSave(file.contents);
              applyRemappedAnnotations(
                file.contents,
                lineAnnotations,
              );
            },
          });
          detachEditor = editor.edit(fileInstance);
          if (shouldFocusWhenReady) {
            shouldFocusWhenReady = false;
            editor.focus({ lineNumber: line ?? "first-visible", preventScroll: true });
          }
        }
        syncContainerBackground();
        revealLinkedLine();
      });
    });

    return () => {
      disposed = true;
      visibilityObserver?.disconnect();
      readingPosition?.destroy();
      readingPosition = undefined;
      document.removeEventListener("selectionchange", readSelection);
      rootEl?.removeEventListener("pointerdown", dismissLinkedLine);
      rootEl?.removeEventListener("mousedown", preserveFileFindNavigationFocus);
      rootEl?.removeEventListener("keydown", allowDialogEscape, true);
      rootEl?.removeEventListener("keydown", isolateFileFindEvents);
      findPositionObserver?.disconnect();
      window.removeEventListener("resize", syncFileEditorFindPosition);
      fileFindPanelObserver?.disconnect();
      fileFindPanelObserver = null;
      stopCommentFormEvents();
      detachSymbolGesture();
      unsubscribe();
      if (saveTimer) void flushSave();
      detachEditor?.();
      detachEditor = null;
      editor?.cleanUp();
      editor = null;
      unmountComments();
      fileInstance?.cleanUp();
      fileInstance = null;
    };
  });

  $effect(() => {
    void isDark;
    if (!fileInstance) return;
    void setDiffWorkerPoolTheme(isDark);
    untrack(() => fileInstance?.setOptions(buildOptions()));
    untrack(() => fileInstance?.setThemeType(isDark ? "dark" : "light"));
    untrack(() => syncContainerBackground());
  });

  $effect(() => {
    void annotationVersion;
    void draft.range;
    void draft.editingCommentId;
    void draft.filePath;
    if (!fileInstance) return;
    untrack(syncAnnotations);
  });

  $effect(() => {
    void filePath;
    void displayPath;
    void contents;
    const nextCommentPath = displayPath || filePath;
    if (renderedCommentPath !== nextCommentPath) {
      if (draft.value.trim()) untrack(savePendingDraft);
      else if (draft.range) untrack(resetDraft);
      renderedCommentPath = nextCommentPath;
    }
    lastSavedContents = contents;
    latestContents = contents;
    setSaveState("idle");
    if (!fileInstance) return;
    fileInstance.setOptions(buildOptions());
    unmountComments();
    fileInstance.render({
      file: buildFile(contents),
      lineAnnotations: buildAnnotations(),
      forceRender: true,
    });
    untrack(() => syncContainerBackground());
    untrack(() => revealLinkedLine());
  });
</script>

<div class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
  <div
    bind:this={rootEl}
    class="pierre-file-host relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain text-[length:var(--solus-code-font-size,0.8125rem)] leading-[1.6]"
  ></div>

  <div bind:this={draftFormWrapper} class="solus-inline-draft-portal">
    {#if draft.filePath === commentPath && draft.range}
      {#snippet quoteAction()}
        <Button size="xs" variant="ghost" onclick={() => draft.range && quoteLines(draft.range)}>Quote</Button>
      {/snippet}
      <CommentComposer
        bind:this={draftForm}
        secondaryActions={canQuote && !draft.editingCommentId ? quoteAction : undefined}
        onSave={saveComment}
        onCancel={resetDraft}
        anchorLabel={draft.rangeLabel}
        initialValue={draft.value}
        onFormValueChange={updateDraftValue}
        placeholder="What should change here?"
        submitLabel="Add comment"
        surface="embedded"
        editorClass="min-h-16 rounded-lg border border-input bg-background px-2.5 py-1 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/24 dark:bg-input/32 [&_.cm-content]:![font-weight:400]"
      />
    {/if}
  </div>

  {#if isReadOnly && canQuote && readOnlySelection}
    {@const range = readOnlySelection}
    <div class="absolute top-2 right-4 z-10">
      <Button size="sm" variant="outline" onmousedown={(event) => event.preventDefault()} onclick={() => quoteLines(range)}>
        Quote L{range.startLine}{range.endLine > range.startLine ? `–L${range.endLine}` : ""}
      </Button>
    </div>
  {/if}
  <DiffActionBar tabId={targetTabId} filePath={commentPath} />
</div>

<style>
  .pierre-file-host {
    --diffs-font-family: var(--solus-code-font-family);
    --diffs-font-size: var(--solus-code-font-size, 0.75rem);
    --diffs-line-height: calc(var(--solus-code-font-size, 0.75rem) * 1.6);
    user-select: text;
    -webkit-user-select: text;
  }
  :global(.solus-inline-draft-portal) {
    display: none;
  }
  :global([data-annotation-slot] > .solus-inline-draft-portal) {
    display: block;
    padding: 0.5rem 0.75rem 0.625rem;
    user-select: text;
    -webkit-user-select: text;
  }
  :global([data-annotation-slot] > .solus-inline-draft-portal textarea) {
    caret-color: AccentColor !important;
    user-select: text !important;
    -webkit-user-select: text !important;
  }
</style>
