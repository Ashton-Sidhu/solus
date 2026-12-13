<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { fly } from "svelte/transition";
  import type { Editor, EditorEvents } from "@tiptap/core";
  import type { PlanComment, PlanCommentReply } from "@solus/contracts/types";
  import { uuid } from "@solus/contracts/uuid";
  import { portal } from "../portal";
  import { CommentComposer } from "../ui/comment-composer";
  import { toasts } from "../../lib/toasts";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import type { BindingId } from "../../lib/keybindings/manifest";
  import PlanCommentsRail from "../plan/PlanCommentsRail.svelte";
  import { measureAnchors, type MeasuredAnchor } from "./lib/anchors";
  import {
    addCommentHighlight,
    commentHighlightPositions,
    commentHighlightsKey,
    removeCommentHighlight,
    showCommentHighlights,
  } from "./lib/comment-highlights";
  import { drawerFrame, type PaneBox } from "./lib/rail-layout";
  import { getCommentViewer } from "./lib/comment-viewer";
  import {
    prosePosToTextOffset,
    findMarkElement,
    findMarkElements,
    scrollAndFlashMark,
    resolveHoveredComment,
  } from "../plan/lib/comments";

  interface Props {
    editor: Editor | null;
    scrollContainer: HTMLDivElement | null;
    comments: PlanComment[];
    onAdd: (comment: PlanComment) => void;
    onEdit: (commentId: string, text: string) => void;
    onDelete: (commentId: string) => void;
    onReply: (commentId: string, reply: PlanCommentReply) => void;
    onResolve: (commentId: string, resolved: boolean) => void;
    onRead: (commentId: string) => void;
    startCommentBinding: BindingId;
    footer?: Snippet;
    flushSave?: () => Promise<void>;
    canComment?: boolean;
    railOpen?: boolean;
    railFolded?: boolean;
    threadAnchors?: { id: string; pos: number }[];
  }

  let {
    editor,
    scrollContainer,
    comments,
    onAdd,
    onEdit,
    onDelete,
    onReply,
    onResolve,
    onRead,
    startCommentBinding,
    footer,
    flushSave,
    canComment = $bindable(false),
    railOpen = $bindable(true),
    railFolded = false,
    threadAnchors = $bindable([]),
  }: Props = $props();

  let selectionRange = $state<{
    from: number;
    to: number;
    selectedText: string;
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);
  let commentFormAnchor = $state<{ left: number; top: number; width: number } | null>(null);

  const viewer = getCommentViewer();
  $effect(() => {
    canComment = !!selectionRange && !commentFormAnchor && viewer().canReply;
  });

  let activeRailCommentId = $state<string | null>(null);
  let hoveredRailCommentId = $state<string | null>(null);
  let hoveredMarkId = $state<string | null>(null);
  let editingCommentId = $state<string | null>(null);

  const hasComments = $derived(comments.length > 0);
  const railVisible = $derived(railOpen && hasComments && !railFolded);
  const drawerVisible = $derived(railOpen && hasComments && railFolded);

  let lastFolded: boolean | null = null;
  $effect(() => {
    if (lastFolded === railFolded) return;
    lastFolded = railFolded;
    railOpen = !railFolded;
  });

  const highlightedCommentId = $derived(
    hoveredRailCommentId ?? hoveredMarkId ?? activeRailCommentId,
  );
  const focusedCardId = $derived(hoveredMarkId ?? activeRailCommentId);

  $effect(() => {
    const el = scrollContainer;
    if (!el) return;
    const onOver = (e: MouseEvent) => {
      hoveredMarkId = resolveHoveredComment(e, comments)?.comment.id ?? null;
    };
    el.addEventListener("pointerover", onOver);
    return () => el.removeEventListener("pointerover", onOver);
  });

  $effect(() => {
    const el = scrollContainer;
    void comments;
    void editor?.state.doc;
    const id = highlightedCommentId;
    if (!el) return;
    void tick().then(() => {
      el.querySelectorAll(".plan-comment-active").forEach((m) =>
        m.classList.remove("plan-comment-active"),
      );
      if (id) for (const part of findMarkElements(el, id)) part.classList.add("plan-comment-active");
    });
  });

  let anchors = $state.raw<MeasuredAnchor[]>([]);
  const anchoredIds = $derived(new Set(anchors.map((anchor) => anchor.id)));
  const inlineLocal = $derived(comments.filter((comment) => anchoredIds.has(comment.id)));
  const pageLocal = $derived(comments.filter((comment) => !anchoredIds.has(comment.id)));
  let drawerBox = $state<PaneBox | null>(null);
  let drawerEl: HTMLDivElement | null = $state(null);
  let settled = $state(true);
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function measureDrawer() {
    const rect = scrollContainer?.getBoundingClientRect();
    drawerBox = rect
      ? drawerFrame(
          { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
        )
      : null;
  }

  $effect(() => {
    if (!drawerVisible) return;
    measureDrawer();
    void tick().then(() => drawerEl?.focus({ preventScroll: true }));
  });

  function markMoving() {
    settled = false;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => (settled = true), 140);
  }

  $effect(() => {
    const el = scrollContainer;
    const ed = editor;
    if (!el || !hasComments) {
      anchors = [];
      threadAnchors = [];
      return;
    }
    const trackScroll = railVisible;
    let frame = 0;
    function measure() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        anchors = measureAnchors(el, comments);
      });
    }
    function updatePositions() {
      threadAnchors = commentHighlightPositions(ed);
      measure();
    }
    function onTransaction({ transaction }: EditorEvents["transaction"]) {
      if (transaction.docChanged || transaction.getMeta(commentHighlightsKey)) updatePositions();
    }
    function onScroll() {
      markMoving();
      measure();
    }
    ed?.on("transaction", onTransaction);
    if (trackScroll) el.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(() => {
      markMoving();
      if (drawerVisible) measureDrawer();
      measure();
    });
    observer.observe(el);
    if (ed) observer.observe(ed.view.dom);
    updatePositions();
    return () => {
      ed?.off("transaction", onTransaction);
      el.removeEventListener("scroll", onScroll);
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (settleTimer) clearTimeout(settleTimer);
    };
  });

  useKeybinding(() => startCommentBinding, () => startComment(), {
    enabled: () => canComment,
  });

  $effect(() => {
    const ed = editor;
    if (!ed) return;
    const onSelection = () => {
      if (!ed.view.hasFocus()) {
        selectionRange = null;
        return;
      }
      const { from, to } = ed.state.selection;
      if (from === to) {
        selectionRange = null;
        return;
      }
      const selectedText = ed.state.doc.textBetween(from, to, " ");
      if (selectedText.trim().length < 3) {
        selectionRange = null;
        return;
      }
      const startCoords = ed.view.coordsAtPos(from);
      const endCoords = ed.view.coordsAtPos(to);
      selectionRange = {
        from,
        to,
        selectedText: selectedText.trim(),
        top: startCoords.top,
        bottom: endCoords.bottom,
        left: startCoords.left,
        right: endCoords.right,
      };
    };
    ed.on("selectionUpdate", onSelection);
    return () => ed.off("selectionUpdate", onSelection);
  });

  $effect(() => {
    const c = comments;
    const ed = editor;
    if (!ed) return;
    showCommentHighlights(ed, c);
  });

  $effect(() => {
    const el = scrollContainer;
    if (!el) return;
    el.addEventListener("click", handleCommentClick);
    el.addEventListener("keydown", handleThreadKeys);
    return () => {
      el.removeEventListener("click", handleCommentClick);
      el.removeEventListener("keydown", handleThreadKeys);
    };
  });

  function clearCommentDraft() {
    selectionRange = null;
    commentFormAnchor = null;
  }

  export function startComment() {
    if (!selectionRange) return;
    const width = Math.min(500, window.innerWidth - 32);
    commentFormAnchor = {
      left: Math.max(16, Math.min(selectionRange.left, window.innerWidth - width - 16)),
      top: selectionRange.bottom + 8,
      width,
    };
  }

  async function handleSaveComment(text: string) {
    if (!selectionRange || !editor) return;
    const container = scrollContainer;
    const savedScroll = container?.scrollTop ?? 0;

    await flushSave?.();

    const textOffset = prosePosToTextOffset(editor, selectionRange.from);
    const newComment: PlanComment = {
      id: uuid(),
      selectedText: selectionRange.selectedText,
      comment: text,
      textOffset,
      createdAt: Date.now(),
      readAt: Date.now(),
    };
    onAdd(newComment);

    addCommentHighlight(editor, selectionRange.from, selectionRange.to, newComment);

    clearCommentDraft();
    railOpen = true;

    await tick();
    if (container) {
      container.scrollTop = savedScroll;
      requestAnimationFrame(() => {
        container.scrollTop = savedScroll;
      });
    }
  }

  function handleCommentClick(e: MouseEvent) {
    if (e.target instanceof Element && e.target.closest(".plan-comments-rail")) return;
    const resolved = resolveHoveredComment(e, comments);
    if (!resolved) {
      activeRailCommentId = null;
      if (railFolded) railOpen = false;
      return;
    }
    railOpen = true;
    activeRailCommentId = resolved.comment.id;
    onRead(resolved.comment.id);
  }

  const orderedThreadIds = $derived(
    [...anchors].sort((a, b) => a.anchorTop - b.anchorTop).map((a) => a.id),
  );

  function handleThreadKeys(e: KeyboardEvent) {
    if (e.key === "Escape" && (activeRailCommentId || drawerVisible)) {
      e.preventDefault();
      e.stopPropagation();
      activeRailCommentId = null;
      if (railFolded) railOpen = false;
      return;
    }
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const ids = orderedThreadIds;
    if (ids.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const current = activeRailCommentId ? ids.indexOf(activeRailCommentId) : -1;
    const next =
      e.key === "ArrowDown"
        ? Math.min(ids.length - 1, current + 1)
        : Math.max(0, (current === -1 ? 0 : current) - 1);
    railOpen = true;
    handleScrollToComment(ids[next]);
  }

  function handleDeleteComment(commentId: string) {
    const deleted = comments.find((c) => c.id === commentId);
    onDelete(commentId);
    if (editingCommentId === commentId) editingCommentId = null;
    if (editor) removeCommentHighlight(editor, commentId);
    if (deleted) {
      toasts.undo("Comment deleted", () => {
        onAdd(deleted);
        railOpen = true;
      });
    }
  }

  export function showThread(commentId: string) {
    void tick().then(() => {
      railOpen = true;
      handleScrollToComment(commentId);
    });
  }

  function handleScrollToComment(commentId: string) {
    activeRailCommentId = commentId;
    onRead(commentId);
    const mark = findMarkElement(scrollContainer, commentId);
    if (!mark || !scrollContainer) return;
    scrollAndFlashMark(scrollContainer, mark);
  }

  function handleReply(commentId: string, text: string) {
    onReply(commentId, { id: uuid(), text, createdAt: Date.now() });
    activeRailCommentId = commentId;
  }

  function handleResolve(commentId: string, resolved: boolean) {
    onResolve(commentId, resolved);
    if (resolved && activeRailCommentId === commentId) activeRailCommentId = null;
  }

</script>

{#if commentFormAnchor}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    use:portal={document.body}
    data-inline-comment-form
    data-solus-ui
    class="fixed cl-form-position"
    style="--cf-left:{commentFormAnchor.left}px;--cf-top:{commentFormAnchor.top}px;--cf-width:{commentFormAnchor.width}px;z-index:10001"
  >
    <CommentComposer
      onSave={handleSaveComment}
      onCancel={clearCommentDraft}
      placeholder="Add comment…"
      submitOn="enter"
    />
  </div>
{/if}

{#snippet threadSurface(placement: "stacked" | "anchored")}
  <PlanCommentsRail
    comments={inlineLocal}
    pageComments={pageLocal}
    onClose={placement === "stacked" ? () => (railOpen = false) : undefined}
    activeCommentId={focusedCardId}
    {editingCommentId}
    {placement}
    {anchors}
    {settled}
    onScrollTo={handleScrollToComment}
    onHover={(commentId) => (hoveredRailCommentId = commentId)}
    onResolve={handleResolve}
    onReply={handleReply}
    onStartEdit={(commentId) => {
      editingCommentId = commentId;
      activeRailCommentId = commentId;
    }}
    onSaveEdit={(commentId, text) => {
      onEdit(commentId, text);
      editingCommentId = null;
    }}
    onCancelEdit={() => (editingCommentId = null)}
    onDelete={handleDeleteComment}
    {footer}
  />
{/snippet}

{#if railVisible}
  <div class="cl-rail-sleeve" transition:fly={{ x: 264, duration: 200, opacity: 0 }}>
    {@render threadSurface("anchored")}
  </div>
{/if}

{#if drawerVisible && drawerBox}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={drawerEl}
    use:portal={document.body}
    data-solus-ui
    data-testid="comments-drawer"
    class="cl-rail-drawer fixed flex flex-col outline-none"
    style="left:{drawerBox.left}px;top:{drawerBox.top}px;width:{drawerBox.width}px;height:{drawerBox.height}px"
    role="complementary"
    aria-label="Comments"
    tabindex="-1"
    transition:fly={{ x: 24, duration: 200, opacity: 0 }}
    onkeydown={(e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      railOpen = false;
    }}
  >
    {@render threadSurface("stacked")}
  </div>
{/if}

<style>
  .cl-form-position {
    left: var(--cf-left);
    top: var(--cf-top);
    width: var(--cf-width);
  }

  .cl-rail-sleeve {
    width: var(--solus-doc-rail-w);
    flex-shrink: 0;
    position: sticky;
    top: 0;
    align-self: flex-start;
    height: var(--doc-viewport-h, 100%);
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding-right: 1.5rem;
    background: transparent;
  }
  .cl-rail-sleeve :global(.plan-comments-rail),
  .cl-rail-drawer :global(.plan-comments-rail) {
    height: auto;
    flex: 1;
    min-height: 0;
  }
  .cl-rail-drawer {
    padding: 0.75rem 0.875rem 0.875rem;
    border-left: 0.0625rem solid var(--solus-container-border);
    background: var(--solus-container-bg);
    box-shadow: var(--solus-popover-shadow);
    z-index: 10000;
  }
</style>
