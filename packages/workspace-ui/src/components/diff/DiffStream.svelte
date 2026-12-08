<script lang="ts">
  import { getAllContexts, onMount, untrack } from "svelte";
  import {
    CodeView,
    type CodeViewDiffItem,
    type FileDiffContentsLoader,
    type FileDiffMetadata,
    type SelectedLineRange,
    type SelectionSide,
  } from "@pierre/diffs";
  import type { DiffComment } from "@solus/contracts/types";
  import type { ReviewComment } from "@solus/contracts/providers";
  import { DIFF_CARD_CSS, DIFF_FIND_HIGHLIGHT_CSS } from "../../lib/diffTheme";
  import { diffRenderOptions } from "../../lib/pierre-diff/options";
  import { DiffFindHighlighter } from "../../lib/diff-find-highlight";
  import type { DiffFindMatch } from "../../lib/diff-state.svelte";
  import { detectMovedBlocks } from "../../lib/diff-moves";
  import { decorateMovedLines } from "../../lib/diff-move-highlight";
  import {
    attachCodeSymbolGesture,
    CODE_SYMBOL_HOVER_CSS,
    type CodeSymbolHit,
  } from "../code-intel/lib/hit-test";
  import type { CodeSymbolAvailability } from "../code-intel/lib/symbol-card";
  import {
    onDiffWorkerPoolReady,
    setDiffWorkerPoolTheme,
    setDiffWorkerPoolLineDiffType,
  } from "../../lib/diff-worker-pool";
  import { isCompactPane, isStackedPane } from "../../lib/pane-width";
  import { resolveFileIcon } from "@solus/client-core/file-icons";
  import { isMarkdownFile } from "../files/lib/markdown-file";
  import { CommentComposer } from "../ui/comment-composer";
  import { DiffAnnotations, type AnnotationMeta, type DiffImageAnnotation } from "./lib/diff-annotations.svelte";
  import type { DiffScope } from "@solus/contracts/types";
  import { workingTreeImagePath } from "./lib/working-tree-image";  import { structuralItemVersion } from "./lib/diff-stream-items";
  import { getInlineCommentDraft } from "./diff-comment-draft.store.svelte";
  import {
    DiffCollapseState,
    appendDiffErgonomicsLabel,
  } from "./lib/diff-ergonomics";
  import type { DiffReviewThread } from "./lib/interdiff-annotations";
  import { buildViewedToggle, type DiffViewedFiles } from "./lib/viewed-toggle";

  const annotationContexts = getAllContexts();
  const ACTION_BAR_SCROLL_GUTTER = 88;
  const DIFF_HEADER_HEIGHT = 40;
  const DIFF_HEADER_HEIGHT_COMPACT = 36;
  const DIFF_HEADER_HEIGHT_PHONE = 32;
  const diffHeaderHeight = $derived(
    isStackedPane(panelWidth)
      ? DIFF_HEADER_HEIGHT_PHONE
      : isCompactPane(panelWidth)
        ? DIFF_HEADER_HEIGHT_COMPACT
        : DIFF_HEADER_HEIGHT,
  );

  function mapSide(side: SelectionSide | undefined): "old" | "new" {
    return side === "deletions" ? "old" : "new";
  }

  function selectionSide(
    side: "old" | "new" | "LEFT" | "RIGHT",
  ): SelectionSide {
    return side === "old" || side === "LEFT" ? "deletions" : "additions";
  }

  interface Props {
    panelWidth: number;
    fileDiffs: FileDiffMetadata[];
    loadDiffFiles?: FileDiffContentsLoader;
    isBinaryFile: (path: string) => boolean;
    workingTreePreview?: { scope: DiffScope["kind"]; root: string; serverId: string };
    isDark: boolean;
    diffStyle: "unified" | "split";
    tokenHighlight: boolean;
    comments: DiffComment[];
    commentsSendWith: "review" | "message";
    commentingDisabled?: boolean;
    reviewThreads: DiffReviewThread[];
    onThreadReply?: (threadId: string, body: string) => Promise<ReviewComment>;
    onThreadResolve?: (threadId: string, resolved: boolean) => Promise<void>;
    onDraftSave: (text: string) => void;
    onDraftCancel: () => void;
    onDraftValueChange: (value: string) => void;
    canOpenFileActions: boolean;
    onFileActions: (path: string, x: number, y: number) => void;
    canOpenConfiguredEditor: boolean;
    onOpenInEditor: (path: string) => void;
    onSaveAsWork?: (path: string) => void;
    onLineRange: (
      filePath: string,
      start: number,
      end: number,
      side: "old" | "new",
    ) => void;
    onLineSelect?: (
      filePath: string,
      start: number,
      end: number,
      side: "old" | "new",
    ) => void;
    onLineClearSelect?: (filePath: string) => void;
    onEditComment: (c: DiffComment) => void;
    onDeleteComment: (id: string) => void;
    onSymbolHit?: (filePath: string, hit: CodeSymbolHit) => void;
    symbolAvailability?: (filePath: string, hit: CodeSymbolHit) => Promise<CodeSymbolAvailability>;
    viewedFiles?: DiffViewedFiles | null;
  }

  let {
    panelWidth,
    fileDiffs,
    loadDiffFiles,
    isBinaryFile,
    workingTreePreview,
    isDark,
    diffStyle,
    tokenHighlight,
    comments,
    commentsSendWith,
    commentingDisabled = false,
    reviewThreads,
    onThreadReply,
    onThreadResolve,
    onDraftSave,
    onDraftCancel,
    onDraftValueChange,
    canOpenFileActions,
    onFileActions,
    canOpenConfiguredEditor,
    onOpenInEditor,
    onSaveAsWork,
    onLineRange,
    onLineSelect,
    onLineClearSelect,
    onEditComment,
    onDeleteComment,
    onSymbolHit,
    symbolAvailability,
    viewedFiles = null,
  }: Props = $props();

  const draft = getInlineCommentDraft();

  const draftInitialValue = $derived(
    draft.value ||
      (draft.editingCommentId
        ? (comments.find((c) => c.id === draft.editingCommentId)?.comment ?? "")
        : ""),
  );

  let rootEl: HTMLDivElement | null = $state(null);
  let draftFormWrapper: HTMLDivElement | null = $state(null);
  let codeView: CodeView<AnnotationMeta> | null = $state(null);

  const collapseState = new DiffCollapseState();
  const moveAnalysis = $derived(detectMovedBlocks(fileDiffs));
  let threadLayoutNonce = $state(0);
  const annotations = new DiffAnnotations(
    annotationContexts,
    () => ({ onThreadReply, onThreadResolve, onEditComment, onDeleteComment, commentsSendWith }),
    () => { threadLayoutNonce++; },
  );

  const findHighlighter = new DiffFindHighlighter();
  let unsubscribeFindScroll: (() => void) | null = null;
  let findRepaintRaf = 0;

  function scheduleFindRepaint() {
    if (findRepaintRaf) return;
    findRepaintRaf = requestAnimationFrame(() => {
      findRepaintRaf = 0;
      if (!codeView) return;
      findHighlighter.repaint(codeView.getRenderedItems(), diffStyle);
    });
  }

  let moveDecorateRaf = 0;

  function scheduleMoveDecorations() {
    if (moveDecorateRaf) return;
    moveDecorateRaf = requestAnimationFrame(() => {
      moveDecorateRaf = 0;
      if (!codeView) return;
      decorateMovedLines(codeView.getRenderedItems(), moveAnalysis, diffStyle);
    });
  }

  function hasTextHunks(fileDiff: FileDiffMetadata): boolean {
    return fileDiff.hunks.length > 0;
  }

  function nextVersion(item: CodeViewDiffItem<AnnotationMeta>): number {
    return (item.version ?? 0) + 1;
  }

  type PlaceholderKind = "binary" | "empty";
  let placeholderByPath = new Map<string, PlaceholderKind>();
  let imageAnnotations = new Map<string, DiffImageAnnotation>();

  function collectImageAnnotations() {
    const images = new Map<string, DiffImageAnnotation>();
    if (workingTreePreview) {
      const { scope, root, serverId } = workingTreePreview;
      for (const file of fileDiffs) {
        const path = workingTreeImagePath(scope, root, file);
        if (!path) continue;
        const previous = imageAnnotations.get(file.name);
        const image = previous?.file === file && previous.request.path === path && previous.request.serverId === serverId
          ? previous
          : { kind: "image" as const, file, request: { serverId, path } };
        images.set(file.name, image);
      }
    }
    imageAnnotations = images;
  }

  function buildStructuralItems(): CodeViewDiffItem<AnnotationMeta>[] {
    placeholderByPath = new Map();
    return fileDiffs.map((fileDiff) => {
      const moved = moveAnalysis.byFile.get(fileDiff.name);
      const collapsed = collapseState.prepare(fileDiff, moved);
      if (!hasTextHunks(fileDiff)) {
        placeholderByPath.set(
          fileDiff.name,
          isBinaryFile(fileDiff.name) ? "binary" : "empty",
        );
      }
      const displayed = collapseState.displayFile(fileDiff);
      return {
        id: fileDiff.name,
        type: "diff" as const,
        fileDiff: displayed,
        annotations: [],
        collapsed: untrack(() => collapsed),
        version: structuralItemVersion(codeView?.getItem(fileDiff.name), displayed, collapsed),
      };
    });
  }

  function toggleCollapse(filePath: string) {
    if (!codeView) return;
    const item = codeView.getItem(filePath);
    if (!item || item.type !== "diff") return;

    const itemTop = codeView.getTopForItem(filePath);
    const wasCollapsed = item.collapsed === true;

    const file = fileDiffs.find((candidate) => candidate.name === filePath);
    if (wasCollapsed && file && collapseState.expandFormat(file))
      item.fileDiff = file;
    collapseState.setCollapsed(filePath, !wasCollapsed);
    item.collapsed = !wasCollapsed;
    item.version = nextVersion(item);
    if (!codeView.updateItem(item)) return;

    if (itemTop != null && itemTop < codeView.getScrollTop()) {
      codeView.scrollTo({ type: "item", id: filePath, align: "start" });
    }
  }
  function toggleViewed(filePath: string, viewed: boolean) {
    viewedFiles?.toggle(filePath);
    const item = codeView?.getItem(filePath);
    if (item?.type === "diff" && (item.collapsed === true) !== viewed) toggleCollapse(filePath);
  }

  function expandFormatHunks(filePath: string) {
    if (!codeView) return;
    const file = fileDiffs.find((candidate) => candidate.name === filePath);
    const item = codeView.getItem(filePath);
    if (
      !file ||
      !item ||
      item.type !== "diff" ||
      !collapseState.expandFormat(file)
    )
      return;
    item.fileDiff = file;
    item.version = nextVersion(item);
    codeView.updateItem(item);
  }
  function baseName(path: string): string {
    return path.split("/").pop() ?? path;
  }
  function dirName(path: string): string {
    const i = path.lastIndexOf("/");
    return i >= 0 ? path.slice(0, i + 1) : "";
  }
  function buildTypeBadge(filePath: string): HTMLElement {
    const span = document.createElement("span");
    span.className = "diff-type-badge";
    span.innerHTML = resolveFileIcon(filePath).svg;
    return span;
  }

  function buildHeaderPrefix(filePath: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "diff-file-header";
    wrap.addEventListener("contextmenu", (event) => {
      if (!canOpenFileActions) return;
      event.preventDefault();
      onFileActions(filePath, event.clientX, event.clientY);
    });
    wrap.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("button")) return;
      if (window.getSelection()?.toString()) return;
      toggleCollapse(filePath);
    });
    wrap.appendChild(buildCollapseButton(filePath));
    wrap.appendChild(buildTypeBadge(filePath));

    const path = document.createElement("span");
    path.className = "diff-file-path";

    const prevName = fileDiffs.find((f) => f.name === filePath)?.prevName;
    if (prevName && prevName !== filePath) {
      const rename = document.createElement("span");
      rename.className = "diff-file-rename";
      rename.textContent = `${baseName(prevName)} → `;
      path.appendChild(rename);
    }

    const dir = dirName(filePath);
    if (dir) {
      const dirEl = document.createElement("span");
      dirEl.className = "diff-file-dir";
      dirEl.textContent = dir;
      path.appendChild(dirEl);
    }
    const nameEl = document.createElement("span");
    nameEl.className = "diff-file-name";
    nameEl.textContent = baseName(filePath);
    path.appendChild(nameEl);

    wrap.appendChild(path);
    return wrap;
  }

  const CHEVRON_SVG = `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3.5 2L6.5 5L3.5 8" stroke="currentColor" stroke-width="0.625" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  function buildCollapseButton(filePath: string): HTMLElement {
    const item = codeView?.getItem(filePath);
    const isCollapsed = item?.collapsed === true;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `collapse-button${isCollapsed ? "" : " is-open"}`;
    button.setAttribute("aria-expanded", String(!isCollapsed));
    button.setAttribute(
      "aria-label",
      isCollapsed ? "Expand diff" : "Collapse diff",
    );
    button.innerHTML = CHEVRON_SVG;
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleCollapse(filePath);
    });
    return button;
  }

  function buildOpenInEditorButton(filePath: string): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", "Open in configured editor");
    button.title = "Open in configured editor";
    button.className = "labelled-action-btn header-action-btn";
    button.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 256 256">` +
      `<path d="M224,104a8,8,0,0,1-16,0V59.32l-82.34,82.34a8,8,0,0,1-11.32-11.32L196.68,48H152a8,8,0,0,1,0-16h64a8,8,0,0,1,8,8Zm-40,24a8,8,0,0,0-8,8v72H48V80h72a8,8,0,0,0,0-16H48A16,16,0,0,0,32,80V208a16,16,0,0,0,16,16H176a16,16,0,0,0,16-16V136A8,8,0,0,0,184,128Z"></path>` +
      `</svg>`;
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpenInEditor(filePath);
    });
    return button;
  }

  function buildFileActionsButton(filePath: string): HTMLElement | null {
    if (!canOpenFileActions) return null;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "header-action-btn";
    button.setAttribute("aria-label", "File actions");
    button.title = "File actions";
    button.innerHTML = DOTS_SVG;
    button.setAttribute("aria-haspopup", "menu");
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const anchor = button.getBoundingClientRect();
      onFileActions(filePath, anchor.left, anchor.bottom);
    });
    return button;
  }

  function buildSaveAsWorkButton(filePath: string): HTMLElement | null {
    if (!onSaveAsWork || !isMarkdownFile(filePath)) return null;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "labelled-action-btn header-action-btn";
    button.textContent = "Save as work";
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onSaveAsWork(filePath);
    });
    return button;
  }

  const DOTS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 256 256"><path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z"></path></svg>`;
  const COPY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 256 256"><path d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"></path></svg>`;
  const CHECK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 256 256"><path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"></path></svg>`;

  function buildCopyPathButton(filePath: string): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "header-action-btn copy-path-btn";
    button.setAttribute("aria-label", "Copy file path");
    button.setAttribute("title", "Copy path");
    button.innerHTML = COPY_SVG;
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard.writeText(filePath).then(() => {
        button.innerHTML = CHECK_SVG;
        button.setAttribute("title", "Copied!");
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          button.innerHTML = COPY_SVG;
          button.setAttribute("title", "Copy path");
        }, 1400);
      });
    });
    return button;
  }

  const PLACEHOLDER_LABELS = {
    binary: "Binary file — no text diff",
    empty: "No text changes",
  } satisfies Record<PlaceholderKind, string>;

  function buildHeaderMetadata(filePath: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "header-actions";
    const file = fileDiffs.find((candidate) => candidate.name === filePath);
    const moved = moveAnalysis.byFile.get(filePath);
    const unreviewed = collapseState.isUnreviewed(filePath);
    if (file)
      appendDiffErgonomicsLabel(
        wrap,
        file,
        moved,
        unreviewed,
        collapseState.hasCollapsedFormat(file)
          ? () => expandFormatHunks(filePath)
          : null,
      );
    const kind = placeholderByPath.get(filePath);
    if (kind) {
      const label = document.createElement("span");
      label.className = "diff-placeholder-label";
      label.setAttribute("data-testid", "diff-placeholder-label");
      label.textContent = PLACEHOLDER_LABELS[kind];
      wrap.appendChild(label);
    }
    if (viewedFiles) wrap.appendChild(buildViewedToggle(filePath, viewedFiles, toggleViewed));
    wrap.appendChild(buildCopyPathButton(filePath));
    const saveAsWorkBtn = buildSaveAsWorkButton(filePath);
    if (saveAsWorkBtn) wrap.appendChild(saveAsWorkBtn);
    if (canOpenConfiguredEditor) wrap.appendChild(buildOpenInEditorButton(filePath));
    const openBtn = buildFileActionsButton(filePath);
    if (openBtn) wrap.appendChild(openBtn);
    return wrap;
  }

  function paintItemBackgrounds() {
    for (const item of codeView?.getRenderedItems() ?? []) {
      item.element.style.backgroundColor = "transparent";
      if (collapseState.isUnreviewed(item.id))
        item.element.dataset.solusUnreviewed = "";
      else delete item.element.dataset.solusUnreviewed;
    }
  }

  function syncStickyContainerBackground() {
    const container = rootEl?.firstElementChild;
    const stickyContainer = container?.children[1];
    if (container instanceof HTMLElement) {
      container.style.backgroundColor = "transparent";
    }
    if (stickyContainer instanceof HTMLElement) {
      stickyContainer.style.backgroundColor = "transparent";
    }
    paintItemBackgrounds();
  }

  function buildOptions() {
    return {
      ...diffRenderOptions({
        isDark,
        diffStyle,
        lineDiffType: "none",
        hunkSeparators: "line-info-basic",
        loadDiffFiles,
        disableFileHeader: false,
        extraCSS: `${DIFF_FIND_HIGHLIGHT_CSS}\n${CODE_SYMBOL_HOVER_CSS}\n${DIFF_CARD_CSS}`,
      }),
      lineHoverHighlight: "number" as const,
      enableLineSelection: !commentingDisabled,
      enableGutterUtility: !commentingDisabled,
      stickyHeaders: true,
      layout: {
        paddingTop: 12,
        paddingBottom: ACTION_BAR_SCROLL_GUTTER,
        gap: 20,
      },
      itemMetrics: { diffHeaderHeight },
      onPostRender: () => {
        paintItemBackgrounds();
        scheduleMoveDecorations();
        scheduleFindRepaint();
      },
      renderHeaderPrefix: (
        _fileDiff: FileDiffMetadata,
        context: { item: { id: string } },
      ) => buildHeaderPrefix(context.item.id),
      renderHeaderMetadata: (
        _fileDiff: FileDiffMetadata,
        context: { item: { id: string } },
      ) => buildHeaderMetadata(context.item.id),
      renderAnnotation: (annotation: { metadata: AnnotationMeta }) => {
        if (annotation.metadata.kind === "draft") {
          return draftFormWrapper ?? document.createElement("div");
        }
        return annotations.render(annotation.metadata);
      },
      onGutterUtilityClick: (
        range: SelectedLineRange,
        context: { item: { id: string } },
      ) => {
        onLineRange(
          context.item.id,
          Math.min(range.start, range.end),
          Math.max(range.start, range.end),
          mapSide(range.side),
        );
      },
      onLineSelected: (
        range: SelectedLineRange | null,
        context: { item: { id: string } },
      ) => {
        if (range) {
          onLineSelect?.(
            context.item.id,
            Math.min(range.start, range.end),
            Math.max(range.start, range.end),
            mapSide(range.side),
          );
        } else {
          onLineClearSelect?.(context.item.id);
        }
      },
    };
  }

  onMount(() => {
    if (!rootEl) return;
    let disposed = false;

    const filePathForHit = (hit: CodeSymbolHit): string | null => {
      const shadow = hit.lineElement.getRootNode();
      if (!(shadow instanceof ShadowRoot)) return null;
      const item = codeView
        ?.getRenderedItems()
        .find((candidate) => candidate.element === shadow.host);
      return item?.id ?? null;
    };
    const detachSymbolGesture = onSymbolHit && symbolAvailability
      ? attachCodeSymbolGesture(rootEl, {
          onHit: (hit) => {
            const filePath = filePathForHit(hit);
            if (filePath) onSymbolHit(filePath, hit);
          },
          availability: (hit) => {
            const filePath = filePathForHit(hit);
            return filePath ? symbolAvailability(filePath, hit) : Promise.resolve("none");
          },
        })
      : () => {};

    const unsubscribe = onDiffWorkerPoolReady((workerPool) => {
      if (disposed || !rootEl || codeView) return;

      void setDiffWorkerPoolTheme(isDark).then(() => {
        if (disposed || !rootEl || codeView) return;
        codeView = new CodeView<AnnotationMeta>(buildOptions(), workerPool);
        codeView.setup(rootEl);
        unsubscribeFindScroll = codeView.subscribeToScroll(() =>
          scheduleFindRepaint(),
        );
        syncStickyContainerBackground();
      });
    });

    return () => {
      disposed = true;
      unsubscribe();
      detachSymbolGesture();
      if (findRepaintRaf) cancelAnimationFrame(findRepaintRaf);
      findRepaintRaf = 0;
      if (moveDecorateRaf) cancelAnimationFrame(moveDecorateRaf);
      moveDecorateRaf = 0;
      unsubscribeFindScroll?.();
      unsubscribeFindScroll = null;
      findHighlighter.destroy();
      annotations.destroy();
      codeView?.cleanUp();
      codeView = null;
    };
  });

  $effect(() => {
    void diffStyle;
    void isDark;
    void diffHeaderHeight;
    void tokenHighlight;
    void loadDiffFiles;
    void commentingDisabled;
    void canOpenFileActions;
    void canOpenConfiguredEditor;
    if (!codeView) return;
    void setDiffWorkerPoolTheme(isDark);
    void setDiffWorkerPoolLineDiffType(tokenHighlight);
    untrack(() => codeView?.setOptions(buildOptions()));
    untrack(() => syncStickyContainerBackground());
  });

  $effect(() => {
    if (!codeView) return;
    void moveAnalysis;
    collectImageAnnotations();
    codeView.setItems(buildStructuralItems());
    untrack(() => {
      void annotations.sync(codeView!, fileDiffs.map((file) => file.name), comments, reviewThreads, draft, imageAnnotations);
    });
    untrack(() => syncStickyContainerBackground());
    untrack(() => {
      const path = pendingFileJump;
      pendingFileJump = null;
      if (path && codeView?.getItem(path)) {
        ensureExpanded(path);
        codeView.scrollTo({ type: "item", id: path, align: "start" });
      }
    });
  });

  $effect(() => {
    for (const comment of comments) { void comment.filePath; void comment.endLine; void comment.side; }
    for (const thread of reviewThreads) { void thread.filePath; void thread.line; void thread.side; void thread.isResolved; }
    void draft.filePath;
    void draft.range?.endLine;
    void draft.range?.side;
    void draft.editingCommentId;
    void threadLayoutNonce;
    void onThreadReply;
    void onThreadResolve;
    void onEditComment;
    void onDeleteComment;
    void commentsSendWith;
    if (!codeView) return;
    untrack(() => {
      void annotations.sync(codeView!, fileDiffs.map((file) => file.name), comments, reviewThreads, draft, imageAnnotations);
    });
    untrack(() => syncStickyContainerBackground());
  });

  const viewedShown = new Map<string, string>();
  $effect(() => {
    const marks = viewedFiles;
    const states = fileDiffs.map((file) => [file.name, marks?.stateFor(file.name) ?? ""] as const);
    const cv = codeView;
    if (!cv) return;
    untrack(() => {
      for (const [path, state] of states) {
        const shown = viewedShown.get(path);
        viewedShown.set(path, state);
        if (shown === undefined || shown === state) continue;
        const item = cv.getItem(path);
        if (!item || item.type !== "diff") continue;
        item.version = nextVersion(item);
        cv.updateItem(item);
      }
    });
  });

  export function getFocusedFile(): string | null {
    if (!codeView) return null;
    const rendered = codeView.getRenderedItems();
    if (!rendered.length) return null;
    const scrollTop = codeView.getScrollTop();
    let focused = rendered[0];
    let bestTop = -Infinity;
    for (const item of rendered) {
      const top = codeView.getTopForItem(item.id);
      if (top !== undefined && top <= scrollTop + 40 && top > bestTop) {
        bestTop = top;
        focused = item;
      }
    }
    return focused.id;
  }

  let pendingFileJump: string | null = null;
  export function scrollToFile(path: string) {
    if (!codeView) {
      pendingFileJump = path;
      return;
    }
    codeView.scrollTo({ type: "item", id: path, align: "start" });
  }

  export function setAllCollapsed(collapsed: boolean) {
    if (!codeView) return;
    for (const fileDiff of fileDiffs) {
      const item = codeView.getItem(fileDiff.name);
      if (!item || item.type !== "diff") continue;
      const formatExpanded = !collapsed && collapseState.expandFormat(fileDiff);
      if ((item.collapsed === true) === collapsed && !formatExpanded) continue;
      collapseState.setCollapsed(fileDiff.name, collapsed);
      if (formatExpanded) item.fileDiff = fileDiff;
      item.collapsed = collapsed;
      item.version = nextVersion(item);
      codeView.updateItem(item);
    }
  }

  export function scrollToLine(
    filePath: string,
    lineNo: number,
    side: "old" | "new",
  ) {
    codeView?.scrollTo({
      type: "line",
      id: filePath,
      lineNumber: lineNo,
      side: selectionSide(side),
      align: "center",
    });
  }

  export function setFindMatches(matches: DiffFindMatch[]) {
    findHighlighter.setMatches(matches);
    scheduleFindRepaint();
  }

  export function setFindActive(match: DiffFindMatch | null) {
    findHighlighter.setActive(match);
    scheduleFindRepaint();
  }

  export function clearFind() {
    findHighlighter.clear();
  }

  export function clearSelectedLines() {
    codeView?.setSelectedLines(null);
  }

  export function ensureExpanded(path: string) {
    if (!codeView) return;
    const item = codeView.getItem(path);
    if (!item || item.type !== "diff") return;
    const file = fileDiffs.find((candidate) => candidate.name === path);
    const formatExpanded = !!file && collapseState.expandFormat(file);
    if (item.collapsed !== true && !formatExpanded) return;
    collapseState.setCollapsed(path, false);
    if (formatExpanded && file) item.fileDiff = file;
    item.collapsed = false;
    item.version = nextVersion(item);
    codeView.updateItem(item);
  }
</script>

<div
  bind:this={rootEl}
  class="diff-stream-root flex-1 min-h-0 min-w-0 relative"
></div>

<div bind:this={draftFormWrapper} class="solus-inline-draft-portal">
  {#if draft.filePath && draft.range}
    <CommentComposer
      onSave={onDraftSave}
      onCancel={onDraftCancel}
      anchorLabel={draft.rangeLabel}
      initialValue={draftInitialValue}
      onFormValueChange={onDraftValueChange}
      placeholder="What should change here?"
      submitLabel="Add comment"
      surface="embedded"
      editorClass="min-h-16 rounded-lg border border-input bg-background px-2.5 py-1 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/24 dark:bg-input/32 [&_.cm-content]:![font-weight:400]"
    />
  {/if}
</div>

<style>
  .diff-stream-root {
    clip-path: inset(8px 0 0 0);
    overflow-y: auto;
    overscroll-behavior-y: contain;
    --diffs-font-family: var(--solus-code-font-family);
    --diffs-font-size: var(--solus-code-font-size, 0.75rem);
    --diffs-line-height: calc(var(--solus-code-font-size, 0.75rem) * 1.6);
    font-size: var(--solus-code-font-size, 0.75rem);
    line-height: 1.6;
  }

  :global(.collapse-button) {
    border: 0;
    background: transparent;
    padding: 0;
    color: var(--solus-text-tertiary);
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 0.3125rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition:
      transform 200ms cubic-bezier(0.16, 1, 0.3, 1),
      color 160ms ease,
      background-color 160ms ease;
    transform: rotate(0deg);
    cursor: pointer;
  }

  :global(.collapse-button.is-open) {
    transform: rotate(90deg);
  }

  :global(.collapse-button:hover) {
    color: var(--solus-file-header-name);
    background: var(--solus-surface-hover);
  }

  :global(.collapse-button:active) {
    transform: rotate(0deg) scale(0.96);
  }

  :global(.collapse-button.is-open:active) {
    transform: rotate(90deg) scale(0.96);
  }

  :global(.diff-file-header) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    overflow: hidden;
    cursor: pointer;
  }

  :global(.diff-type-badge) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  :global(.diff-type-badge svg) {
    display: block;
    width: 14px;
    height: 14px;
  }

  :global(.diff-file-path) {
    display: flex;
    align-items: baseline;
    min-width: 0;
    font-family: var(--solus-code-font-family);
    font-size: var(--text-workspace-chrome);
    line-height: var(--text-workspace-chrome--line-height);
  }

  :global(.diff-file-dir) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.75rem;
    color: var(--solus-text-tertiary);
  }

  :global(.diff-file-name) {
    flex-shrink: 0;
    white-space: nowrap;
    font-weight: 600;
    color: var(--solus-text-primary);
  }

  :global(.diff-file-rename) {
    flex-shrink: 0;
    white-space: nowrap;
    color: var(--solus-text-tertiary);
    opacity: 0.7;
  }

  :global(.header-actions) {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
  }

  :global(.diff-placeholder-label) {
    font-size: var(--text-xs);
    font-style: italic;
    color: var(--solus-text-tertiary);
    white-space: nowrap;
    margin-right: 0.375rem;
    flex-shrink: 0;
  }

  :global(.diff-ergonomics-label) {
    border: 0;
    background: transparent;
    padding: 0;
    margin-right: 0.375rem;
    color: var(--solus-text-tertiary);
    font-size: var(--text-xs);
    font-style: italic;
    white-space: nowrap;
  }

  :global(button.diff-ergonomics-label) {
    cursor: pointer;
  }
  :global(.diff-ergonomics-label.is-unreviewed) {
    color: var(--solus-accent);
    font-style: normal;
    font-weight: 500;
  }

  .diff-stream-root :global(diffs-container) {
    margin-inline: 0.75rem;
    border-radius: var(--radius-md);
    overflow: clip;
    overflow-clip-margin: 1px;
    box-shadow: var(--solus-diff-card-shadow);
  }

  .diff-stream-root :global(diffs-container[data-solus-unreviewed]) {
    box-shadow:
      inset 0.125rem 0 0 color-mix(in srgb, var(--solus-accent) 70%, transparent),
      var(--solus-diff-card-shadow);
  }

  :global(.header-action-btn) {
    border: 0;
    background: transparent;
    padding: 0;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 0.375rem;
    color: var(--solus-text-tertiary);
    transition:
      background-color 160ms ease,
      color 160ms ease;
    cursor: pointer;
  }

  :global(.header-action-btn:hover) {
    color: var(--solus-text-primary);
    background: var(--solus-surface-hover);
  }

  :global(.labelled-action-btn) {
    width: auto;
    height: 1.5rem;
    gap: 0.375rem;
    padding-inline: 0.5rem;
    border-radius: 0.5rem;
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  :global(.labelled-action-btn:hover) {
    color: var(--solus-text-primary);
  }

  :global(.viewed-toggle-box) {
    display: inline-grid;
    place-items: center;
    width: 0.75rem;
    height: 0.75rem;
    flex-shrink: 0;
    border-radius: 0.1875rem;
    box-shadow: inset 0 0 0 0.0625rem currentColor;
  }

  :global(.viewed-toggle.is-viewed) {
    color: var(--solus-text-primary);
  }

  :global(.viewed-toggle.is-viewed .viewed-toggle-box) {
    background: var(--solus-accent);
    box-shadow: none;
    color: var(--primary-foreground);
  }

  :global(.viewed-toggle.is-dismissed) {
    color: var(--warning);
  }

  :global(.header-action-btn:focus-visible) {
    outline: 0.125rem solid var(--solus-accent);
    outline-offset: 0.0625rem;
  }

  :global(.solus-inline-draft-portal) {
    display: none;
  }

  :global([data-annotation-slot] > .solus-inline-draft-portal) {
    display: block;
    padding: 0.5rem 0.75rem 0.625rem;
  }
</style>
