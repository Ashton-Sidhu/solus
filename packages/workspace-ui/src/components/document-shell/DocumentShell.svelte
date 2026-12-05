<script lang="ts">
  import type { Editor, AnyExtension, Node } from "@tiptap/core";
  import type { Snippet } from "svelte";
  import { tick, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import SessionNameInput from "../session/SessionNameInput.svelte";
  import {
    Bold as TextBIcon,
    Italic as TextItalicIcon,
    Strikethrough as TextStrikethroughIcon,
    Code as CodeIcon,
    Link2 as LinkSimpleIcon,
    List as ListBulletsIcon,
    ListOrdered as ListNumbersIcon,
    Quote as QuotesIcon,
    Minus as MinusIcon,
    Table as TableIcon,
    FileType2 as MarkdownLogoIcon,
    CaseSensitive as TextAaIcon,
    Undo2 as ArrowUUpLeftIcon,
    Redo2 as ArrowUUpRightIcon,
    Search as MagnifyingGlassIcon,
    Ellipsis as DotsThreeIcon,
    ChevronDown as CaretDownIcon,
  } from "@lucide/svelte";
  import { runtime, getSettingsContext, getSurfaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { blurActiveTextInputOnMobile } from "../../lib/inputFocus";
  import DocumentEditor from "../editor/DocumentEditor.svelte";
  import FindReplaceBar from "../editor/FindReplaceBar.svelte";
  import DocumentOutline from "./DocumentOutline.svelte";
  import SelectionBubble from "./SelectionBubble.svelte";
  import { extractHeadings, type PlanHeading } from "./headings";
  import { countThreadsByHeading } from "../comments/lib/anchors";
  import { hasOutlineMarginRoom, sectionJumpIndex } from "./lib/outline";
  import { bylineContent } from "./lib/byline";
  import { formatSavedAgo } from "./saveStatus";
  import { liveStatus } from "../work/lib/live-status";
  import WorkSavedStatus from "../work/WorkSavedStatus.svelte";
  import type { LiveEditorBinding } from "../editor/lib/live-editor";
  import { isActive, cmd } from "./toolbar";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import type { BindingId } from "../../lib/keybindings/manifest";
  import type { Scope } from "../../lib/keybindings/types";
  import { createArtifactEmbedExtension } from "../editor/artifactEmbedExtension";
  import { createHtmlBlockExtension } from "../editor/htmlBlockExtension";
  import { createMermaidBlockExtension } from "../editor/mermaidBlockExtension";
  import EditorVoiceControl from "../input/EditorVoiceControl.svelte";
  import { Button } from "../ui/button";
  import { PAGE_PILL_GROUP, PAGE_PILL_ICON_BTN } from "../../lib/page-chrome";
  import ParentPageCrumb from "../ui/list-page/ParentPageCrumb.svelte";

  interface Props {
    title: string;
    breadcrumb?: string;
    onOpenWorkspace?: () => void;
    onRenameTitle?: (title: string) => void;
    content: string;
    placeholder?: string;
    minimizeOutline?: boolean;
    editorClass: string;
    extraExtensions?: AnyExtension[];
    personReferenceView?: Node;

    scope: Scope;
    bindings: { close: BindingId; save: BindingId; copy: BindingId; find?: BindingId; pinOutline?: BindingId };

    readOnly?: boolean;
    live?: LiveEditorBinding | null;
    onSave: (md: string) => void | Promise<void>;
    onDirtyChange?: (dirty: boolean) => void;
    onClose: () => void;
    onEscape?: () => void;

    rootTestId?: string;
    scrollAriaLabel?: string;

    rootClass?: string;

    onCommentSelection?: () => void;
    canCommentSelection?: boolean;
    onAskSolus?: (selectedText: string) => void;

    threadAnchors?: { id: string; pos: number }[];
    railWidth?: string;
    railFoldBelow?: number;

    onEditorReady?: (editor: Editor) => void;
    tiptapEditor?: Editor | null;
    scrollContainer?: HTMLDivElement | null;

    documentMeta?: Snippet;
    documentActions?: Snippet<[{
      copied: boolean;
      copy: () => void;
      startRename?: () => void;
    }]>;
    rail?: Snippet<[{ folded: boolean }]>;
    footer?: Snippet;
    overlays?: Snippet;
  }

  let {
    title,
    breadcrumb,
    onOpenWorkspace,
    onRenameTitle,
    content,
    placeholder = "",
    minimizeOutline = false,
    editorClass,
    extraExtensions = [],
    personReferenceView,
    scope,
    bindings,
    readOnly = false,
    live = null,
    onSave,
    onDirtyChange,
    onClose,
    onEscape,
    rootTestId,
    scrollAriaLabel = "Document",
    rootClass = "",
    onCommentSelection,
    canCommentSelection = false,
    onAskSolus,
    threadAnchors = [],
    railWidth = "0px",
    railFoldBelow = 920,
    onEditorReady,
    tiptapEditor = $bindable(null),
    scrollContainer = $bindable(null),
    documentMeta,
    documentActions,
    rail,
    footer,
    overlays,
  }: Props = $props();

  const session = getSurfaceContext();
  const theme = getSettingsContext();
  const embedOptions = {
    worksStore: session.worksStore,
    onOpen: (workId: string) => session.openWork(workId),
    onOpenSecondary: (workId: string) => session.openWork(workId),
  };
  const documentBlocks = {
    personReference: untrack(() => personReferenceView),
    artifactEmbed: createArtifactEmbedExtension({ ...embedOptions, isDark: () => theme.isDark }),
    htmlBlock: createHtmlBlockExtension({ isDark: () => theme.isDark }),
    mermaidBlock: createMermaidBlockExtension(),
  };
  const embedChoices = $derived.by(() => {
    const works = session.worksStore.visibleWorks.sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    return works
      .filter((work) => work.type === "artifact")
      .map((work) => ({ workId: work.id, title: work.title, updatedAt: work.updatedAt }));
  });

  $effect(() => {
    void session.worksStore.loadAll();
  });

  let shellWidth = $state(0);
  const compactToolbar = $derived(shellWidth > 0 && shellWidth < 48 * 16);
  const railFolded = $derived(
    railWidth !== "0px" && shellWidth > 0 && shellWidth < railFoldBelow,
  );

  let editorRef: DocumentEditor | null = $state(null);
  let editorMode = $state<"rich" | "raw">("rich");
  let editorFocused = $state(false);
  let stateVersion = $state(0);
  let didFocusScrollContainer = $state(false);
  let findOpen = $state(false);
  let overflowOpen = $state(false);
  let keyboardInset = $state(0);

  $effect(() => {
    if (!runtime.isTouchDevice) return;
    const vv = window.visualViewport;
    if (!vv) return;
    let prev = 0;
    const onChange = () => {
      const next = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      keyboardInset = next;
      if (next > 0 && prev === 0) requestAnimationFrame(ensureCaretVisible);
      prev = next;
    };
    vv.addEventListener("resize", onChange);
    vv.addEventListener("scroll", onChange);
    onChange();
    return () => {
      vv.removeEventListener("resize", onChange);
      vv.removeEventListener("scroll", onChange);
    };
  });

  function ensureCaretVisible() {
    const vv = window.visualViewport;
    if (!tiptapEditor || !scrollContainer || !vv || keyboardInset <= 0) return;
    try {
      const caret = tiptapEditor.view.coordsAtPos(tiptapEditor.state.selection.head);
      const visibleBottom = vv.offsetTop + vv.height;
      const margin = 28;
      if (caret.bottom > visibleBottom - margin) {
        scrollContainer.scrollTop += caret.bottom - (visibleBottom - margin);
      }
    } catch {
    }
  }

  let renaming = $state(false);
  function startRename() {
    if (!onRenameTitle) return;
    renaming = true;
  }

  let copied = $state(false);
  let isSaving = $state(false);
  let hasPendingSave = $state(false);
  let saveFailed = $state(false);
  let lastSavedAt = $state<number | null>(null);
  let savedStatusNow = $state(Date.now());

  const showSaving = $derived(hasPendingSave || isSaving);

  const wordCount = $derived.by(() => {
    void stateVersion;
    const trimmed = tiptapEditor?.state.doc.textContent.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  });
  const byline = $derived(bylineContent(wordCount));

  const canUndo = $derived.by(() => {
    void stateVersion;
    return tiptapEditor?.can().undo() ?? false;
  });
  const canRedo = $derived.by(() => {
    void stateVersion;
    return tiptapEditor?.can().redo() ?? false;
  });

  let tocHeadings = $state<PlanHeading[]>([]);
  const hasOutline = $derived(editorMode === "rich" && tocHeadings.length >= 2);
  const showTocRail = $derived(hasOutline);
  let activeHeadingPos = $state<number | null>(null);
  const threadCounts = $derived(
    countThreadsByHeading(threadAnchors, tocHeadings.map((h) => h.pos)),
  );

  let outlinePinned = $state(false);
  let outlineJumping = $state(false);
  let outlineAtTop = $state(true);
  const outlineHasMarginRoom = $derived(
    hasOutlineMarginRoom(shellWidth),
  );
  const contentsOpensFromHeader = $derived(
    hasOutline && !outlineHasMarginRoom,
  );
  let contentsPopoverOpen = $state(false);
  $effect(() => {
    if (!contentsOpensFromHeader) contentsPopoverOpen = false;
  });
  let scrollHeight = $state(0);
  let outlineJumpTimer: ReturnType<typeof setTimeout> | null = null;
  let tocTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressScrollSpy = false;
  let suppressScrollSpyTimer: ReturnType<typeof setTimeout> | null = null;
  let statePending = false;

  function keepSavedStatusFresh() {
    const interval = setInterval(() => {
      savedStatusNow = Date.now();
    }, 10_000);
    return () => clearInterval(interval);
  }

  $effect(() => {
    if (lastSavedAt === null) return;
    return keepSavedStatusFresh();
  });

  $effect(() => {
    if (didFocusScrollContainer || !scrollContainer) return;
    didFocusScrollContainer = true;
    blurActiveTextInputOnMobile();
    if (runtime.shouldSuppressFocus) return;
    void tick().then(() => scrollContainer?.focus({ preventScroll: true }));
  });

  $effect(() => {
    return () => {
      if (tocTimer) clearTimeout(tocTimer);
      if (suppressScrollSpyTimer) clearTimeout(suppressScrollSpyTimer);
      if (outlineJumpTimer) clearTimeout(outlineJumpTimer);
    };
  });

  function handleSectionJump(e: KeyboardEvent) {
    if (!hasOutline || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const index = sectionJumpIndex(e.code, tocHeadings.length);
    if (index === null) return;
    e.preventDefault();
    outlineJumping = true;
    if (outlineJumpTimer) clearTimeout(outlineJumpTimer);
    outlineJumpTimer = setTimeout(() => (outlineJumping = false), 900);
    scrollToHeading(tocHeadings[index].pos);
  }

  $effect(() => {
    if (!scrollContainer || !tiptapEditor || tocHeadings.length === 0) return;
    let scrollPending = false;
    const compute = () => {
      scrollPending = false;
      if (!tiptapEditor || !scrollContainer || suppressScrollSpy) return;
      if (!minimizeOutline) outlineAtTop = scrollContainer.scrollTop <= 1;
      const atBottom =
        scrollContainer.scrollTop + scrollContainer.clientHeight >=
        scrollContainer.scrollHeight - 2;
      if (atBottom) {
        activeHeadingPos = tocHeadings[tocHeadings.length - 1]?.pos ?? null;
        return;
      }
      const containerTop = scrollContainer.getBoundingClientRect().top;
      let active: number | null = tocHeadings[0]?.pos ?? null;
      for (const h of tocHeadings) {
        try {
          const c = tiptapEditor.view.coordsAtPos(h.pos);
          if (c.top - containerTop <= 64) active = h.pos;
          else break;
        } catch {
          break;
        }
      }
      activeHeadingPos = active;
    };
    const handler = () => {
      if (!minimizeOutline && scrollContainer) outlineAtTop = scrollContainer.scrollTop <= 1;
      if (scrollPending) return;
      scrollPending = true;
      requestAnimationFrame(compute);
    };
    compute();
    scrollContainer.addEventListener("scroll", handler, { passive: true });
    return () => scrollContainer?.removeEventListener("scroll", handler);
  });

  useScope(() => scope, { exclusive: false, pre: true });
  useKeybinding(() => bindings.close, () => {
    if (contentsPopoverOpen) contentsPopoverOpen = false;
    else if (findOpen) findOpen = false;
    else (onEscape ?? onClose)();
  });
  useKeybinding(() => bindings.save, () => flushSave());
  useKeybinding(() => bindings.copy, () => handleCopy());
  useKeybinding(() => bindings.find!, () => { findOpen = true; }, { enabled: () => !!bindings.find });
  useKeybinding(
    () => bindings.pinOutline!,
    () => {
      if (contentsOpensFromHeader) contentsPopoverOpen = !contentsPopoverOpen;
      else outlinePinned = !outlinePinned;
    },
    { enabled: () => !!bindings.pinOutline && hasOutline },
  );

  function bumpState() {
    if (statePending) return;
    statePending = true;
    requestAnimationFrame(() => {
      statePending = false;
      stateVersion++;
    });
  }

  function handleEditorReady(editor: Editor) {
    tiptapEditor = editor;
    editor.on("selectionUpdate", bumpState);
    editor.on("update", () => {
      bumpState();
      if (tocTimer) clearTimeout(tocTimer);
      tocTimer = setTimeout(() => {
        tocHeadings = extractHeadings(editor);
      }, 150);
    });
    tocHeadings = extractHeadings(editor);
    onEditorReady?.(editor);
  }

  $effect(() => {
    void content;
    const editor = tiptapEditor;
    if (!editor) return;
    void tick().then(() => {
      tocHeadings = extractHeadings(editor);
    });
  });

  function handleEditorInput() {
    if (keyboardInset > 0) requestAnimationFrame(ensureCaretVisible);
    if (readOnly || live) return;
    if (!hasPendingSave) {
      hasPendingSave = true;
      onDirtyChange?.(true);
    }
  }

  function handleEditorChange(md: string) {
    if (readOnly || live) return;
    void saveContent(md);
  }

  export async function flushSave() {
    if (live) return;
    editorRef?.cancelPendingEmit();
    const md =
      editorRef?.getCurrentMarkdown() ?? tiptapEditor?.getMarkdown() ?? content;
    await saveContent(md);
  }

  export function getCurrentMarkdown(): string {
    return (
      editorRef?.getCurrentMarkdown() ?? tiptapEditor?.getMarkdown() ?? content
    );
  }

  function handleCopy() {
    navigator.clipboard
      .writeText(getCurrentMarkdown())
      .then(() => {
        copied = true;
        setTimeout(() => (copied = false), 1800);
      })
      .catch(() => {});
  }

  async function saveContent(md: string) {
    if (readOnly) return;
    hasPendingSave = false;
    isSaving = true;
    try {
      await onSave(md);
      saveFailed = false;
      lastSavedAt = Date.now();
      savedStatusNow = lastSavedAt;
      if (!hasPendingSave) onDirtyChange?.(false);
    } catch (err) {
      saveFailed = true;
      toasts.error("Couldn't save document", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      isSaving = false;
    }
  }

  function handleAskSolus() {
    const editor = tiptapEditor;
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, " ").trim();
    if (selected) onAskSolus?.(selected);
  }

  function scrollToHeading(pos: number) {
    if (!tiptapEditor || !scrollContainer) return;
    const coords = tiptapEditor.view.coordsAtPos(pos);
    const containerTop = scrollContainer.getBoundingClientRect().top;
    const headroom = 24;
    activeHeadingPos = pos;
    suppressScrollSpy = true;
    if (suppressScrollSpyTimer) clearTimeout(suppressScrollSpyTimer);
    suppressScrollSpyTimer = setTimeout(() => {
      suppressScrollSpy = false;
    }, 600);
    scrollContainer.scrollBy({
      top: coords.top - containerTop - headroom,
      behavior: "smooth",
    });
  }
</script>

{#snippet renameField()}
  <span class="flex h-[1.875rem] w-80 min-w-24 max-w-full shrink items-center">
    <SessionNameInput
      value={title}
      variant="row"
      class="text-workspace-chrome font-medium"
      onCommit={(next) => {
        renaming = false;
        onRenameTitle?.(next);
      }}
      onCancel={() => (renaming = false)}
    />
  </span>
{/snippet}

{#snippet saveStatusChip()}
  <div class="doc-shell-save-status inline-flex min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-(--solus-text-tertiary) transition-opacity duration-(--duration-base)">
    {#if live}
      {@const status = liveStatus(live.live)}
      {#if status.label === "Saved"}
        <WorkSavedStatus />
      {:else}
        <span class="size-[0.3125rem] shrink-0 rounded-full {status.tone === 'ok' ? 'bg-(--solus-art-3)' : status.tone === 'busy' ? 'bg-(--solus-accent)' : 'bg-(--solus-status-error)'}" aria-hidden="true"></span>
        <span data-testid="live-status">{status.label}</span>
      {/if}
    {:else if showSaving}
      <span class="size-[0.3125rem] shrink-0 rounded-full bg-(--solus-accent)" aria-hidden="true"></span>
      <span>Saving…</span>
    {:else if saveFailed}
      <button
        type="button"
        class="mx-[-0.25rem] cursor-pointer whitespace-nowrap rounded-sm border-0 bg-transparent px-1 py-px text-[inherit] font-medium transition-[background,color] duration-(--duration-quick) ease-(--ease-premium) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-secondary) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--solus-accent-border) motion-reduce:transition-none"
        onclick={() => void flushSave()}
        title="The last save failed — click to retry"
      >
        Retry save
      </button>
    {:else if lastSavedAt !== null}
      <WorkSavedStatus label={formatSavedAgo(lastSavedAt, savedStatusNow)} />
    {/if}
  </div>
{/snippet}

{#snippet contentsTrigger()}
  <button
    type="button"
    class="doc-shell-contents-btn"
    class:active={contentsPopoverOpen}
    aria-haspopup="dialog"
    aria-expanded={contentsPopoverOpen}
    aria-label="Contents"
    title="Contents"
    onclick={() => (contentsPopoverOpen = !contentsPopoverOpen)}
  ><CaretDownIcon size={12} /></button>
{/snippet}

{#snippet toolbarActions()}
  {@render documentActions?.({
    copied,
    copy: handleCopy,
    startRename: onRenameTitle ? startRename : undefined,
  })}
{/snippet}

{#snippet voiceControl()}
  <span class="doc-shell-voice contents">
    <EditorVoiceControl
      onTranscript={(transcript) => editorRef?.insertTranscript(transcript)}
      focused={editorFocused}
      disabled={readOnly || editorMode !== "rich"}
    />
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  data-testid={rootTestId}
  data-solus-ui
  bind:clientWidth={shellWidth}
  role="dialog"
  aria-label={title}
  tabindex="-1"
  onkeydown={handleSectionJump}
  class="doc-shell-root {rootClass} relative [container:doc-shell/inline-size] flex h-full flex-col overflow-hidden bg-(--solus-container-bg)"
>

  <header
    class="workspace-titlebar doc-shell-toolbar relative flex shrink-0 items-center"
    class:doc-shell-toolbar--compact={compactToolbar}
  >
    {#if !compactToolbar}
    <div class="doc-shell-title-cluster flex min-w-0 items-center gap-2.5">
      {#if onOpenWorkspace}
        <span class="-ml-[7px] flex shrink-0 items-center">
          <ParentPageCrumb page="folio" onOpen={onOpenWorkspace} />
        </span>
      {/if}
      {#if breadcrumb}
        <span class="doc-shell-breadcrumb" title={breadcrumb}>{breadcrumb} /</span>
      {/if}
      {#if renaming}
        {@render renameField()}
      {:else if onRenameTitle}
        <button type="button" class="doc-shell-title" ondblclick={startRename} title="{title} — double-click to rename">{title}</button>
      {:else}
        <span class="doc-shell-title" title={title}>{title}</span>
      {/if}
      {#if contentsOpensFromHeader}{@render contentsTrigger()}{/if}
      {@render saveStatusChip()}
    </div>

    <div class="min-w-4 flex-auto"></div>

    <div class="doc-shell-header-actions flex shrink-0 items-center gap-1.5">
      <div role="group" aria-label="Editor controls" class={PAGE_PILL_GROUP}>
        {@render voiceControl()}
        <Button
          variant="ghost"
          size="sm"
          class="{PAGE_PILL_ICON_BTN} h-7 cursor-pointer px-2.5 text-workspace-chrome font-normal"
          onclick={() => editorRef?.toggleMode()}
          title={editorMode === "rich" ? "View raw markdown" : "View rendered editor"}
        >{editorMode === "rich" ? "Markdown" : "Editor"}</Button>
        {@render documentMeta?.()}
      </div>
      {@render toolbarActions()}
    </div>
    {:else}
    <div class="doc-shell-toolbar-row flex items-center gap-1">
      {#if renaming}
      {@render renameField()}
      {@render documentMeta?.()}
      {:else}
      <button type="button" disabled={readOnly} class="doc-shell-toolbar-btn" class:active={overflowOpen} aria-pressed={overflowOpen} onclick={() => (overflowOpen = !overflowOpen)} title="Formatting" aria-label="Formatting"><TextAaIcon size={14} /></button>

      <div class="min-w-2 flex-auto"></div>

      {#if contentsOpensFromHeader}{@render contentsTrigger()}{/if}
      <div role="group" aria-label="Editor controls" class={PAGE_PILL_GROUP}>
        {@render voiceControl()}
        <Button variant="ghost" size="icon-sm" class="{PAGE_PILL_ICON_BTN} cursor-pointer" onclick={() => editorRef?.toggleMode()} title={editorMode === "rich" ? "View raw markdown" : "View rendered editor"} aria-label="Toggle markdown view">
          {#if editorMode === "rich"}<MarkdownLogoIcon strokeWidth={1.5} class="size-4" />{:else}<TextAaIcon strokeWidth={1.5} class="size-4" />{/if}
        </Button>
        {@render documentMeta?.()}
      </div>
      {/if}
      {@render toolbarActions()}
    </div>

    {#if overflowOpen && !readOnly}
      <button type="button" class="doc-shell-overflow-backdrop" aria-label="Close menu" onclick={() => (overflowOpen = false)}></button>
      <div class="doc-shell-overflow-menu menu-surface" transition:fly={{ y: -6, duration: 130, opacity: 0 }}>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "bold")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleBold()); overflowOpen = false; }} title="Bold" aria-label="Bold"><TextBIcon size={14} weight="bold" /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "italic")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleItalic()); overflowOpen = false; }} title="Italic" aria-label="Italic"><TextItalicIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "link")} onclick={() => { editorRef?.openLinkPopover(); overflowOpen = false; }} title="Link" aria-label="Link"><LinkSimpleIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn doc-shell-toolbar-text" class:active={isActive(tiptapEditor, stateVersion, "heading", { level: 1 })} onclick={() => { cmd(tiptapEditor, (c) => c.toggleHeading({ level: 1 })); overflowOpen = false; }} title="Heading 1">H<sub>1</sub></button>
        <button type="button" class="doc-shell-toolbar-btn doc-shell-toolbar-text" class:active={isActive(tiptapEditor, stateVersion, "heading", { level: 2 })} onclick={() => { cmd(tiptapEditor, (c) => c.toggleHeading({ level: 2 })); overflowOpen = false; }} title="Heading 2">H<sub>2</sub></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "bulletList")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleBulletList()); overflowOpen = false; }} title="Bullet list" aria-label="Bullet list"><ListBulletsIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "taskList")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleTaskList()); overflowOpen = false; }} title="Task list" aria-label="Task list"><ListBulletsIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" disabled={!canUndo} onclick={() => { cmd(tiptapEditor, (c) => c.undo()); overflowOpen = false; }} title="Undo" aria-label="Undo"><ArrowUUpLeftIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" disabled={!canRedo} onclick={() => { cmd(tiptapEditor, (c) => c.redo()); overflowOpen = false; }} title="Redo" aria-label="Redo"><ArrowUUpRightIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "strike")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleStrike()); overflowOpen = false; }} title="Strikethrough" aria-label="Strikethrough"><TextStrikethroughIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "code")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleCode()); overflowOpen = false; }} title="Inline code" aria-label="Inline code"><CodeIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn doc-shell-toolbar-text" class:active={isActive(tiptapEditor, stateVersion, "heading", { level: 3 })} onclick={() => { cmd(tiptapEditor, (c) => c.toggleHeading({ level: 3 })); overflowOpen = false; }} title="Heading 3">H<sub>3</sub></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "orderedList")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleOrderedList()); overflowOpen = false; }} title="Numbered list" aria-label="Numbered list"><ListNumbersIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "blockquote")} onclick={() => { cmd(tiptapEditor, (c) => c.toggleBlockquote()); overflowOpen = false; }} title="Blockquote" aria-label="Blockquote"><QuotesIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" onclick={() => { cmd(tiptapEditor, (c) => c.setHorizontalRule()); overflowOpen = false; }} title="Divider" aria-label="Divider"><MinusIcon size={14} /></button>
        <button type="button" class="doc-shell-toolbar-btn" class:active={isActive(tiptapEditor, stateVersion, "table")} onclick={() => { cmd(tiptapEditor, (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })); overflowOpen = false; }} title="Insert table" aria-label="Insert table"><TableIcon size={14} /></button>
        {#if bindings.find}
          <button type="button" class="doc-shell-toolbar-btn" class:active={findOpen} onclick={() => { findOpen = !findOpen; overflowOpen = false; }} title="Find & replace" aria-label="Find and replace"><MagnifyingGlassIcon size={14} /></button>
        {/if}
      </div>
    {/if}
    {/if}

    {#if contentsPopoverOpen}
      <button
        type="button"
        class="doc-shell-overflow-backdrop"
        aria-label="Close contents"
        onclick={() => (contentsPopoverOpen = false)}
      ></button>
      <div
        class="doc-outline-popover"
        role="dialog"
        aria-label="Contents"
        transition:fly={{ y: -6, duration: 130, opacity: 0 }}
      >
        <DocumentOutline
          standalone
          autoFocusFilter
          headings={tocHeadings}
          activePos={activeHeadingPos}
          {threadCounts}
          pinned
          jumping={false}
          atTop={false}
          onScrollTo={(pos) => {
            contentsPopoverOpen = false;
            scrollToHeading(pos);
          }}
        />
      </div>
    {/if}
  </header>

  <div class="relative flex flex-1 min-h-0">
    {#if findOpen && tiptapEditor}
      <div class="doc-find-sleeve" transition:fly={{ y: -6, duration: 140, opacity: 0 }}>
        <FindReplaceBar {readOnly} editor={tiptapEditor} onClose={() => (findOpen = false)} />
      </div>
    {/if}
    {#if showTocRail}
      <div class="doc-shell-toc-sleeve ml-3 shrink-0 grow-0 basis-22 @min-[90rem]:basis-38 pt-10 pr-3.5 pb-8"
        style:height="{scrollHeight}px">
        <DocumentOutline
          headings={tocHeadings}
          activePos={activeHeadingPos}
          {threadCounts}
          pinned={outlinePinned}
          jumping={outlineJumping}
          atTop={minimizeOutline || !outlineHasMarginRoom ? false : outlineAtTop}
          canRevealPanel={outlineHasMarginRoom}
          onScrollTo={scrollToHeading}
        />
      </div>
    {/if}


    <div
      class="doc-shell-column flex min-w-0 flex-1 flex-col"
      style:--solus-doc-byline={byline}
      style:--solus-doc-rail-w={railFolded ? "0px" : railWidth}
    >
    <!-- svelte-ignore a11y_no_noninteractive_tabindex: Focusable so keyboard users can scroll immediately on open. -->
    <div
      bind:this={scrollContainer}
      bind:clientHeight={scrollHeight}
      class="doc-shell-scroll min-h-0 flex-1 overflow-y-auto overscroll-y-contain outline-none [-webkit-overflow-scrolling:touch]"
      style:padding-bottom={keyboardInset > 0 ? `${keyboardInset}px` : undefined}
      tabindex="0"
      role="region"
      aria-label={scrollAriaLabel}
    >
      <div class="doc-shell-page" class:doc-shell-page-source={editorMode === "raw"} style:--doc-viewport-h="{scrollHeight}px">
      <DocumentEditor
        bind:this={editorRef}
        value={content}
        {readOnly}
        {live}
        onValueChange={handleEditorChange}
        onInput={handleEditorInput}
        onFocus={() => (editorFocused = true)}
        onBlur={() => (editorFocused = false)}
        onEditorReady={handleEditorReady}
        onModeChange={(m) => (editorMode = m)}
        onAskSolus={onAskSolus ? () => onAskSolus("") : undefined}
        {extraExtensions}
        {documentBlocks}
        artifactChoices={embedChoices}
        {placeholder}
        class={editorClass}
      />
      {@render rail?.({ folded: railFolded })}
      </div>
    </div>

    {@render footer?.()}
    </div>
  </div>

  <SelectionBubble
    editor={tiptapEditor}
    {readOnly}
    onLink={() => editorRef?.openLinkPopover()}
    onComment={onCommentSelection && canCommentSelection ? onCommentSelection : undefined}
    onAskSolus={onAskSolus ? handleAskSolus : undefined}
  />
</div>

{@render overlays?.()}

<style>
  .doc-shell-contents-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 1.125rem;
    height: 1.125rem;
    margin-left: -0.25rem;
    border: 0;
    border-radius: 0.3125rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium);
  }
  .doc-shell-contents-btn:hover,
  .doc-shell-contents-btn.active {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .doc-shell-contents-btn:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.0625rem;
  }

  .doc-outline-popover {
    position: absolute;
    top: calc(100% - 0.25rem);
    left: 0.75rem;
    z-index: 44;
    width: min(20rem, calc(100% - 1.5rem));
  }

  .doc-shell-toolbar {
    height: var(--solus-chrome-row-h, 2.5rem);
    padding-left: max(1.375rem, var(--solus-chrome-lead-inset, 0px));
  }

  .doc-shell-breadcrumb {
    min-width: 0;
    max-width: 12rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: 'Geist Mono', var(--solus-code-font-family);
    font-size: var(--text-xs);

    color: var(--solus-text-tertiary);
  }
  .doc-shell-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-workspace-chrome);
    font-weight: 500;
    color: var(--solus-text-primary);
    background: transparent;
    border: none;
    padding: 0;
    text-align: left;
  }
  button.doc-shell-title {
    cursor: pointer;
  }
  button.doc-shell-title:hover {
    color: var(--solus-accent);
  }
  button.doc-shell-title:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.125rem;
    border-radius: 0.25rem;
  }
  .doc-shell-voice :global(.rc-bar-mic) {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 9999px;
  }
  .doc-shell-voice :global(.rc-bar-mic svg) {
    width: 1rem;
    height: 1rem;
    stroke-width: 1.5;
  }
  .doc-shell-voice :global(.rc-bar-mic:enabled:hover) {
    background: var(--muted);
  }
  .doc-shell-header-actions {
    padding-right: max(0.875rem, var(--solus-pane-chrome-inset, 3.25rem));
  }
  .doc-shell-toc-sleeve {
    position: relative;
    z-index: 20;
  }
  .doc-shell-page {
    display: flex;
    align-items: flex-start;
    width: min(100%, calc(var(--solus-doc-measure) + 7rem + var(--solus-doc-rail-w, 0px)));
    margin-inline: auto;
  }
  .doc-shell-page > :global(.solus-doc-editor-wrap) {
    flex: 1 1 auto;
    width: auto;
    min-width: 0;
  }
  .doc-shell-page-source {
    width: 100%;
    padding-inline: var(--solus-doc-pad-x);
  }
  .doc-shell-toolbar-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.875rem;
    height: 1.875rem;
    border-radius: 0.4375rem;
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--solus-text-tertiary);
    background: transparent;
    border: none;
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium),
      transform 80ms var(--ease-premium);
  }
  .doc-shell-toolbar-btn:hover {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .doc-shell-toolbar-btn:active {
    transform: scale(0.96);
  }
  .doc-shell-toolbar-btn.active {
    background: var(--solus-accent-light);
    color: var(--solus-accent);
  }
  .doc-shell-toolbar-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .doc-shell-toolbar-btn:disabled:hover {
    background: transparent;
    color: var(--solus-text-tertiary);
  }
  .doc-shell-toolbar-btn:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.0625rem;
  }
  .doc-find-sleeve {
    position: absolute;
    top: 0.75rem;
    right: max(1.25rem, var(--solus-pane-chrome-inset, 0px));
    z-index: 30;
  }
  .doc-shell-toolbar-text {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .doc-shell-toolbar-text sub {
    font-size: var(--text-xs);
    vertical-align: baseline;
    position: relative;
    top: 0.0625rem;
    margin-left: -0.0313rem;
  }
  @container doc-shell (max-width: 45rem) {
    .doc-shell-toc-sleeve {
      display: none;
    }
  }

  .doc-shell-scroll {
    scrollbar-gutter: stable;
  }

  .doc-shell-toolbar--compact {
    display: flex;
    height: var(--solus-chrome-row-h, 2.5rem);
    padding-left: 0;
  }
  .doc-shell-toolbar-row {
    flex: 1;
    align-self: stretch;
    min-width: 0;
    gap: 0.375rem;
    padding: 0 0.625rem 0 max(0.625rem, var(--solus-chrome-lead-inset, 0px));
    margin-right: max(0.625rem, var(--solus-pane-chrome-inset, 3.25rem));
    overflow-x: auto;
    scrollbar-width: none;
    flex-wrap: nowrap;
    -webkit-overflow-scrolling: touch;
  }
  .doc-shell-toolbar-row::-webkit-scrollbar {
    display: none;
  }
  .doc-shell-overflow-backdrop {
    position: fixed;
    inset: 0;
    z-index: 39;
    background: transparent;
    border: none;
    cursor: default;
  }
  .doc-shell-overflow-menu {
    position: absolute;
    top: calc(100% - 0.25rem);
    right: 0.5rem;
    z-index: 40;
    display: grid;
    grid-template-columns: repeat(5, 1.875rem);
    gap: 0.125rem;
    padding: 0.375rem;
  }

  @media (max-width: 767px) {
    .doc-shell-toolbar--compact {
      height: auto;
    }
    .doc-shell-toolbar-row {
      padding-block: 0.375rem;
    }
    .doc-shell-toolbar-btn {
      width: 2.5rem;
      height: 2.5rem;
      border-radius: 0.5rem;
    }
    .doc-shell-toolbar-btn :global(svg) {
      width: 1.1875rem;
      height: 1.1875rem;
    }
    .doc-shell-toolbar-text {
      font-size: var(--text-sm);
    }
    .doc-shell-overflow-menu {
      grid-template-columns: repeat(5, 2.5rem);
    }
    .doc-find-sleeve {
      left: 0.75rem;
      right: 0.75rem;
    }
    .doc-find-sleeve :global(.doc-find-bar) {
      min-width: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .doc-shell-contents-btn,
    .doc-shell-toolbar-btn {
      transition: none !important;
    }
    .doc-shell-toolbar-btn:active {
      transform: none !important;
    }
  }
</style>
