<script lang="ts">
  import type { PrReferenceToken } from "./reference-tokens";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { untrack } from "svelte";
  import { Editor, Extension, type AnyExtension } from "@tiptap/core";
  import { Markdown } from "@tiptap/markdown";
  import { Dropcursor, UndoRedo } from "@tiptap/extensions";
  import Collaboration from "@tiptap/extension-collaboration";
  import CollaborationCaret from "@tiptap/extension-collaboration-caret";
  import { DOCUMENT_LIVE_FIELD } from "@solus/contracts/work-live";
  import type { LiveEditorBinding } from "./lib/live-editor";
  import { createMarkdownParser } from "@solus/document-model/markdown";
  import type { DocumentBlockViews } from "@solus/document-model/schema";
  import { editorSchemaExtensions } from "./lib/editor-schema";
  import { isImageNode, type DocumentImageAttributes } from "./lib/document-image-view";
  import Placeholder from "@tiptap/extension-placeholder";
  import Typography from "@tiptap/extension-typography";
  import { CellFocus } from "./cellFocus";
  import DragHandle from "@tiptap/extension-drag-handle";
  import { SearchExtension } from "./searchExtension";
  import { readAsDataUrl } from "./images";
  import {
    assetFileMarkdown,
    attachmentFilesFromDataTransfer,
    isInlineAssetImage,
    uploadAsset,
  } from "../../lib/asset-upload";
  import { getMarkdownImageContext, isMarkdownVideo, markdownAssetId } from "../conversation/lib/markdown-image";
  import MediaFileModal from "../files/MediaFileModal.svelte";
  import { mediaLocation, mediaPreview } from "../media/lib/media-request";
  import type { MediaGalleryImage } from "../media/lib/media-gallery";
  import type { MediaKind } from "../media/lib/media-source.svelte";
  import {
    SlashCommandExtension,
    filterCommands,
    executeSlashCommand,
    slashMenuIsOpen,
    askSolusCommand,
    embedArtifactCommand,
    type EditorBlockCommand,
  } from "./slashCommands";
  import EditorSlashMenu from "./EditorSlashMenu.svelte";
  import EditorLinkPopover from "./EditorLinkPopover.svelte";
  import EditorLinkPreview from "./EditorLinkPreview.svelte";
  import TableContextMenu from "./TableContextMenu.svelte";
  import TableChrome from "./TableChrome.svelte";
  import { TableFlow } from "./tableFlow";
  import EditorVoiceControl from "../input/EditorVoiceControl.svelte";
  import { dictationInsertion } from "../input/lib/dictation-text";

  const imageContext = getMarkdownImageContext();
  import { portal } from "../portal";
  import { installLiveTableResize } from "./lib/live-table-resize";
  import RawMarkdownEditor from "./RawMarkdownEditor.svelte";
  import WorkEmbedPicker from "./WorkEmbedPicker.svelte";
  import type { WorkEmbedChoice } from "./lib/work-embed";
  import { linkActivation, opensAsVideo } from "./lib/link-preview";
  import { FileLinkExtension } from "./fileLinkExtension";
  import { referencesAsDocumentHtml } from "./reference-clipboard";
  import { requestFilePreview, type FilePreviewRequest } from "../../lib/filePreview";

  interface Props {
    value: string;
    onValueChange: (md: string) => void;
    onInput?: () => void;
    placeholder?: string;
    readOnly?: boolean;
    dictation?: boolean;
    extraExtensions?: AnyExtension[];
    documentBlocks?: DocumentBlockViews;
    onEditorReady?: (editor: Editor) => void;
    onModeChange?: (mode: "rich" | "raw") => void;
    onKeyDown?: (e: KeyboardEvent) => boolean;
    onPlanRefClick?: (planId: string) => void;
    onWorkRefClick?: (workId: string, title?: string) => void;
    onPrRefClick?: (pr: PrReferenceToken) => void;
    onFileRefClick?: (path: string, line?: number) => void;
    onFocus?: () => void;
    onBlur?: () => void;
    onAskSolus?: () => void;
    artifactChoices?: WorkEmbedChoice[];
    class?: string;
    style?: string;
    dragHandle?: boolean;
    live?: LiveEditorBinding | null;
  }

  let {
    value,
    onValueChange,
    onInput,
    placeholder = "",
    readOnly = false,
    dictation = false,
    extraExtensions = [],
    documentBlocks,
    onEditorReady,
    onModeChange,
    onKeyDown,
    onPlanRefClick,
    onWorkRefClick,
    onPrRefClick,
    onFileRefClick,
    onFocus,
    onBlur,
    onAskSolus,
    artifactChoices,
    class: klass = "",
    style = "",
    dragHandle = true,
    live = null,
  }: Props = $props();

  const liveBinding = untrack(() => live);
  let liveRawValue = $state("");

  const URL_RE = /^(https?:\/\/|mailto:)[^\s]+$/i;
  const EMIT_DEBOUNCE_MS = 350;
  let emitTimer: ReturnType<typeof setTimeout> | null = null;

  let wrapperEl: HTMLDivElement | null = $state(null);
  let editorInstance: Editor | null = $state(null);
  let mode = $state<"rich" | "raw">("rich");
  let isFocused = $state(false);
  let rawEditorRef: RawMarkdownEditor | null = $state(null);
  let lastEmittedMd = "";

  let slashActive = $state(false);
  let slashQuery = $state("");
  let slashFrom = $state(0);
  let slashTo = $state(0);
  let slashIndex = $state(0);
  let slashCoords = $state<{
    left: number;
    top: number;
    bottom: number;
  } | null>(null);
  let slashDismissed = $state(false);

  let tableMenuCoords = $state<{
    x: number;
    y: number;
    axis?: "row" | "column";
  } | null>(null);
  let linkPopover = $state<{
    coords: { left: number; top: number; bottom: number };
    from: number;
    to: number;
    initialHref: string;
  } | null>(null);
  let linkPreview = $state<{
    coords: { left: number; top: number; bottom: number };
    href: string;
    isVideo: boolean;
    isImage: boolean;
    pos: number;
  } | null>(null);
  let viewing = $state.raw<FilePreviewRequest | null>(null);
  let isEmbedPickerOpen = $state(false);

  const slashExtras = $derived([
    ...(artifactChoices ? [embedArtifactCommand(() => (isEmbedPickerOpen = true))] : []),
    ...(onAskSolus ? [askSolusCommand(onAskSolus)] : []),
  ]);
  const slashFiltered = $derived(filterCommands(slashQuery, slashExtras));
  const slashMenuOpen = $derived(slashMenuIsOpen(slashActive, slashFiltered.length));

  function mountEditor(element: HTMLDivElement): () => void {
    return untrack(() => {
      const ph = placeholder;
      const exts = extraExtensions;
      const onChange = onValueChange;
      const initialValue = value;
      const initialEditable = !readOnly;
      const dragEnabled = dragHandle;
      const blocks = documentBlocks;

      const editor = new Editor({
        element,
        extensions: [
          ...editorSchemaExtensions({ location: () => mediaLocation(imageContext), view: viewImage }, blocks),
          ...(liveBinding
            ? [
                Collaboration.configure({ document: liveBinding.live.doc, field: DOCUMENT_LIVE_FIELD }),
                CollaborationCaret.configure({ provider: { awareness: liveBinding.live.awareness }, user: liveBinding.user }),
              ]
            : [UndoRedo.configure({ depth: 100 })]),
          Dropcursor.configure({
            width: 2,
            color: "var(--solus-accent)",
            class: "solus-dropcursor",
          }),
          Markdown.configure({ marked: createMarkdownParser() }),
          FileLinkExtension,
          Placeholder.configure({
            includeChildren: false,
            placeholder: ({ editor: e, node }) => {
              if (e.isEmpty) return ph;
              return node.type.name === "paragraph"
                ? "Type ‘/’ for commands…"
                : "";
            },
          }),
          Typography.configure({
            openDoubleQuote: false,
            closeDoubleQuote: false,
            openSingleQuote: false,
            closeSingleQuote: false,
          }),
          CellFocus,
          TableFlow,
          SlashCommandExtension,
          SearchExtension,
          ...(dragEnabled ? [DragHandle] : []),
          Extension.create({
            name: "customShortcuts",
            addKeyboardShortcuts() {
              return {
                "Alt-Shift-s": () =>
                  this.editor.chain().focus().toggleStrike().run(),
                "Alt-Shift-k": () => {
                  openLinkPopover();
                  return true;
                },
              };
            },
          }),
          ...exts,
        ],
        content: liveBinding ? undefined : initialValue || "",
        contentType: "markdown",
        editable: initialEditable,
        coreExtensionOptions: { tabindex: { value: "0" } },
        editorProps: {
          attributes: { class: "prose" },
          handleDOMEvents: {
            click: (_view, event) => {
              if (event.target instanceof Element && event.target.closest("a[href]")) event.preventDefault();
              return false;
            },
          },
          transformPastedHTML: referencesAsDocumentHtml,
          handlePaste: (view, event) => {
            const files = attachmentFilesFromDataTransfer(event.clipboardData);
            if (files.length > 0) {
              void insertAssetFiles(files);
              return true;
            }
            const text = event.clipboardData?.getData("text/plain")?.trim();
            if (text && URL_RE.test(text) && !view.state.selection.empty) {
              editor.chain().focus().setLink({ href: text }).run();
              return true;
            }
            const raw = event.clipboardData?.getData("text/plain");
            const html = event.clipboardData?.getData("text/html");
            if (raw && !html) {
              editor.commands.insertContent(raw, { contentType: "markdown" });
              return true;
            }
            return false;
          },
          handleDrop: (view, event) => {
            const files = attachmentFilesFromDataTransfer(event.dataTransfer);
            if (files.length > 0) {
              const coords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              event.preventDefault();
              void insertAssetFiles(files, coords?.pos);
              return true;
            }
            return false;
          },
          handleKeyDown: (_view, event) => {
            return onKeyDown?.(event) ?? false;
          },
          handleClickOn: (_view, pos, node, nodePos, event) => {
            if (node.type.name === "planReference") {
              event.preventDefault();
              onPlanRefClick?.(node.attrs.planId);
              return true;
            }
            if (node.type.name === "workReference") {
              event.preventDefault();
              onWorkRefClick?.(node.attrs.workId, node.attrs.title);
              return true;
            }
            if (node.type.name === "prReference") {
              event.preventDefault();
              onPrRefClick?.({
                kind: "pr",
                number: node.attrs.number,
                title: node.attrs.title,
                ...(node.attrs.repo && { repo: node.attrs.repo }),
                ...(node.attrs.cwd && { cwd: node.attrs.cwd }),
              });
              return true;
            }
            if (node.type.name === "fileReference") {
              event.preventDefault();
              openFile(node.attrs.path);
              return true;
            }
            const anchor = event.target instanceof Element
              ? event.target.closest<HTMLAnchorElement>("a[href]")
              : null;
            if (!anchor) return false;
            const isImage = node.type.name === "inlineImage";
            if (!isImage && anchor.closest(".doc-image")) return false;

            event.preventDefault();
            const href = anchor.getAttribute("href");
            if (!href) return false;
            const activation = linkActivation(href, event);
            if (activation.kind === "file") {
              openFile(activation.path, activation.line);
              return true;
            }
            if (activation.kind === "open") {
              void localApi.openExternal(href);
              return true;
            }

            const rect = anchor.getBoundingClientRect();
            linkPreview = {
              coords: { left: rect.left, top: rect.top, bottom: rect.bottom },
              href,
              isVideo: opensAsVideo(href, anchor.textContent),
              isImage,
              pos: isImage ? nodePos : pos,
            };
            return !isImage;
          },
        },
      });

      editor.on("transaction", () => {
        const isEditable = editor.isEditable;
        const selEmpty = editor.state.selection.empty;
        const isCode = editor.isActive("codeBlock");

        let newSlash: {
          query: string;
          from: number;
          to: number;
          coords: { left: number; top: number; bottom: number };
        } | null = null;

        if (isEditable && selEmpty && !isCode) {
          const head = editor.state.selection.$head;
          const blockText = head.parent.textBetween(
            0,
            head.parentOffset,
            undefined,
            "￼",
          );
          if (blockText.includes("/")) {
            const match = blockText.match(/(?:^|\s)\/([a-zA-Z0-9]*)$/);
            if (match) {
              const leadingWs = match[0].length - match[0].replace(/^\s+/, "").length;
              const slashOffset = (match.index ?? 0) + leadingWs;
              const from = head.start() + slashOffset;
              const to = head.pos;
              const c = editor.view.coordsAtPos(from);
              newSlash = {
                query: match[1],
                from,
                to,
                coords: { left: c.left, top: c.top, bottom: c.bottom },
              };
            }
          }
        }

        queueMicrotask(() => {
          if (!isEditable || !selEmpty || isCode) {
            if (slashActive) slashActive = false;
            return;
          }

          if (newSlash) {
            const { query: newQuery, from, to, coords } = newSlash;
            if (newQuery !== slashQuery) {
              slashDismissed = false;
              slashIndex = 0;
            }
            if (!slashDismissed) {
              slashFrom = from;
              slashTo = to;
              slashQuery = newQuery;
              slashActive = true;
              slashCoords = coords;
            }
          } else {
            if (slashActive) slashActive = false;
            slashDismissed = false;
          }
        });
      });
      editor.on("update", () => scheduleEmit(onChange));
      editor.on("focus", () => announceFocus(true));
      editor.on("blur", () => announceFocus(false));

      editor.storage.slashCommand.onArrowDown = () => {
        if (!slashMenuOpen) return false;
        slashIndex = (slashIndex + 1) % slashFiltered.length;
        return true;
      };
      editor.storage.slashCommand.onArrowUp = () => {
        if (!slashMenuOpen) return false;
        const len = slashFiltered.length;
        slashIndex = (slashIndex - 1 + len) % len;
        return true;
      };
      editor.storage.slashCommand.onEnter = () => {
        if (!slashMenuOpen) return false;
        const filtered = slashFiltered;
        if (slashIndex < filtered.length) handleSlashSelect(filtered[slashIndex]);
        return true;
      };
      editor.storage.slashCommand.onEscape = () => {
        if (!slashMenuOpen) return false;
        slashActive = false;
        slashDismissed = true;
        return true;
      };

      editorInstance = editor;
      onEditorReady?.(editor);
      const stopLiveTableResize = installLiveTableResize(editor);

      let dragGhost: HTMLDivElement | null = null;
      let onDocDragStart: ((e: DragEvent) => void) | null = null;
      let onDocDragEnd: (() => void) | null = null;
      if (dragEnabled) {
        const ghost = document.createElement("div");
        ghost.style.cssText =
          "position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;";
        document.body.appendChild(ghost);
        dragGhost = ghost;
        onDocDragStart = (e: DragEvent) => {
          if (!(e.target instanceof Element) || !e.target.closest(".drag-handle")) return;
          e.dataTransfer?.setDragImage(ghost, 0, 0);
          element.classList.add("is-dragging");
        };
        onDocDragEnd = () => {
          element.classList.remove("is-dragging");
        };
        document.addEventListener("dragstart", onDocDragStart);
        document.addEventListener("dragend", onDocDragEnd);
      }

      return () => {
        if (emitTimer) clearTimeout(emitTimer);
        emitTimer = null;
        if (onDocDragStart)
          document.removeEventListener("dragstart", onDocDragStart);
        if (onDocDragEnd) document.removeEventListener("dragend", onDocDragEnd);
        dragGhost?.remove();
        stopLiveTableResize();
        editor.destroy();
        editorInstance = null;
      };
    });
  }

  async function insertAssetFiles(files: File[], pos?: number) {
    if (!editorInstance) return;
    for (const file of files) {
      const isImage = isInlineAssetImage(file);
      let src: string;
      try {
        const api = imageContext?.api();
        if (api) {
          const asset = await uploadAsset(api, file);
          if (!isImage) {
            const markdown = assetFileMarkdown(file.name || "attachment", asset.uri);
            const chain = editorInstance.chain().focus();
            if (pos != null) chain.insertContentAt(pos, markdown, { contentType: "markdown" });
            else chain.insertContent(markdown, { contentType: "markdown" });
            chain.run();
            continue;
          }
          src = asset.uri;
        } else if (isImage) {
          src = await readAsDataUrl(file);
        } else {
          continue;
        }
      } catch {
        continue;
      }
      if (!editorInstance) return;
      const chain = editorInstance.chain().focus();
      if (pos != null) {
        chain.insertContentAt(pos, {
          type: "image",
          attrs: { src, alt: file.name },
        });
      } else {
        chain.setImage({ src, alt: file.name });
      }
      chain.run();
    }
  }

  function announceFocus(focused: boolean) {
    queueMicrotask(() => {
      isFocused = focused;
      if (focused) onFocus?.();
      else onBlur?.();
    });
  }

  export function getCurrentMarkdown(): string {
    if (mode === "raw") return rawEditorRef?.getValue() ?? lastEmittedMd;
    return editorInstance ? editorInstance.getMarkdown() : lastEmittedMd;
  }

  function scheduleEmit(emit: (md: string) => void) {
    onInput?.();
    if (emitTimer) clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      emitTimer = null;
      const md = getCurrentMarkdown();
      lastEmittedMd = md;
      emit(md);
    }, EMIT_DEBOUNCE_MS);
  }

  export function cancelPendingEmit() {
    if (emitTimer) {
      clearTimeout(emitTimer);
      emitTimer = null;
    }
  }

  export function flushPendingEmit() {
    if (!emitTimer) return;
    clearTimeout(emitTimer);
    emitTimer = null;
    const md = getCurrentMarkdown();
    lastEmittedMd = md;
    if (liveBinding && mode === "raw") applyRawToLive(md);
    else onValueChange(md);
  }

  $effect(() => {
    const ext = value;
    const m = mode;
    if (!editorInstance || m !== "rich" || liveBinding) return;
    if (ext === lastEmittedMd) return;
    const cur = editorInstance.getMarkdown();
    if (normalizeMd(cur) !== normalizeMd(ext)) {
      editorInstance.commands.setContent(ext || "", {
        emitUpdate: false,
        contentType: "markdown",
      });
    }
  });

  function applyRawToLive(md: string) {
    if (!editorInstance || md === editorInstance.getMarkdown()) return;
    editorInstance.commands.setContent(md, { contentType: "markdown" });
  }

  $effect(() => {
    if (!liveBinding) return;
    const target = liveBinding.live;
    target.beforeRemote = () => {
      if (mode === "raw" && emitTimer) flushPendingRaw();
    };
    target.afterRemote = () => {
      if (mode === "raw" && !emitTimer && editorInstance) liveRawValue = editorInstance.getMarkdown();
    };
    return () => {
      target.beforeRemote = null;
      target.afterRemote = null;
    };
  });

  function flushPendingRaw() {
    if (!emitTimer) return;
    clearTimeout(emitTimer);
    emitTimer = null;
    applyRawToLive(getCurrentMarkdown());
  }

  function normalizeMd(s: string): string {
    return s.replace(/\s+/g, " ").trim();
  }

  $effect(() => {
    editorInstance?.setEditable(!readOnly, false);
  });

  export function focus() {
    if (mode === "raw") rawEditorRef?.focus();
    else editorInstance?.commands.focus();
  }

  export function getEditor(): Editor | null {
    return editorInstance;
  }

  export function insertTranscript(transcript: string): void {
    if (!editorInstance || mode !== "rich") return;
    const { doc, selection } = editorInstance.state;
    const insertion = dictationInsertion(
      transcript,
      doc.textBetween(0, selection.from, "\n", "\n"),
      doc.textBetween(selection.to, doc.content.size, "\n", "\n"),
    );
    if (!insertion) return;
    editorInstance
      .chain()
      .focus()
      .insertContent({ type: "text", text: insertion })
      .run();
  }

  export function getCursorRect(): DOMRect | null {
    if (mode === "raw") return null;
    const wrapperRect = wrapperEl?.getBoundingClientRect() ?? null;
    if (!editorInstance || !wrapperRect) return wrapperRect;
    const { from } = editorInstance.state.selection;
    const coords = editorInstance.view.coordsAtPos(from);
    return new DOMRect(
      wrapperRect.left,
      coords.top,
      wrapperRect.width,
      coords.bottom - coords.top,
    );
  }

  export function toggleMode() {
    flushPendingEmit();
    if (liveBinding && mode === "rich" && editorInstance) liveRawValue = editorInstance.getMarkdown();
    mode = mode === "rich" ? "raw" : "rich";
    onModeChange?.(mode);
    queueMicrotask(() => {
      if (mode === "raw") {
        rawEditorRef?.focus({ preventScroll: true });
      } else {
        editorInstance?.commands.focus("start", { scrollIntoView: false });
      }
    });
  }

  export function getMode(): "rich" | "raw" {
    return mode;
  }

  export function openLinkPopover() {
    if (!editorInstance) return;
    linkPreview = null;
    if (editorInstance.isActive("link") && editorInstance.state.selection.empty) {
      editorInstance.chain().focus().unsetLink().run();
      return;
    }
    const { from, to } = editorInstance.state.selection;
    const c = editorInstance.view.coordsAtPos(from);
    linkPopover = {
      coords: { left: c.left, top: c.top, bottom: c.bottom },
      from,
      to,
      initialHref: editorInstance.isActive("link")
        ? (editorInstance.getAttributes("link").href ?? "")
        : (editorInstance.getAttributes("inlineImage").linkHref ?? ""),
    };
  }

  function applyLink(href: string) {
    if (!editorInstance || !linkPopover) return;
    const { from, to } = linkPopover;
    editorInstance
      .chain()
      .focus()
      .setTextSelection({ from, to })
      .setLink({ href })
      .run();
    linkPopover = null;
    editorInstance.commands.focus();
  }

  function closeLinkPopover() {
    linkPopover = null;
    editorInstance?.commands.focus();
  }

  function openFile(path: string, line?: number) {
    if (onFileRefClick) onFileRefClick(path, line);
    else requestFilePreview({ path, line });
  }

  function viewImage(image: DocumentImageAttributes, kind: MediaKind) {
    const images: MediaGalleryImage[] = [];
    if (kind === "image") {
      editorInstance?.state.doc.descendants((node) => {
        const isImage = isImageNode(node) && !isMarkdownVideo(node.attrs.src, null, markdownAssetId(node.attrs.src));
        if (isImage) images.push({ href: node.attrs.src, name: node.attrs.alt || node.attrs.title });
      });
    }
    viewing = mediaPreview({
      href: image.src,
      name: image.alt || image.title || "",
      kind,
      images,
      location: mediaLocation(imageContext),
    });
  }

  function openPreviewLink() {
    if (!linkPreview) return;
    const { href, isVideo } = linkPreview;
    if (isVideo) {
      editorInstance?.view.focus();
      viewing = mediaPreview({ href, name: "", kind: "video", location: mediaLocation(imageContext) });
    } else void localApi.openExternal(href);
    linkPreview = null;
  }

  function editPreviewLink() {
    if (!editorInstance || !linkPreview) return;
    const { pos, isImage } = linkPreview;
    const chain = editorInstance.chain();
    if (isImage) chain.setNodeSelection(pos).run();
    else chain.setTextSelection(pos).extendMarkRange("link").run();
    linkPreview = null;
    openLinkPopover();
  }

  function removePreviewLink() {
    if (!editorInstance || !linkPreview) return;
    const { pos, isImage } = linkPreview;
    linkPreview = null;
    if (isImage) {
      editorInstance.chain().focus().setNodeSelection(pos).updateAttributes("inlineImage", { linkHref: null, linkTitle: null }).run();
      return;
    }
    editorInstance
      .chain()
      .focus()
      .setTextSelection(pos)
      .extendMarkRange("link")
      .unsetLink()
      .run();
  }

  function handleSlashSelect(cmd: EditorBlockCommand) {
    if (!editorInstance) return;
    executeSlashCommand(editorInstance, cmd, slashFrom, slashTo);
  }

  function insertEmbed(choice: WorkEmbedChoice) {
    if (!editorInstance || !isEmbedPickerOpen) return;
    isEmbedPickerOpen = false;
    editorInstance
      .chain()
      .focus()
      .insertContent([
        { type: "artifactEmbed", attrs: { workId: choice.workId, title: choice.title } },
        { type: "paragraph" },
      ])
      .run();
  }

  function handleContextMenu(e: MouseEvent) {
    if (!editorInstance) return;
    if (e.target instanceof Element && e.target.closest("td, th")) {
      e.preventDefault();
      tableMenuCoords = { x: e.clientX, y: e.clientY };
    }
  }
</script>

<div bind:this={wrapperEl} class="solus-doc-editor-wrap relative {klass}" {style} oncontextmenu={handleContextMenu} role="presentation">
  {#if !editorInstance}
    <ContentSkeleton label="Loading editor" />
  {/if}
  <div
    {@attach mountEditor}
    class="solus-doc-editor"
    class:doc-mode-hidden={mode === "raw"}
  ></div>

  {#if dictation && mode === "rich"}
    <div class="absolute top-1 right-1 z-10">
      <EditorVoiceControl
        onTranscript={insertTranscript}
        focused={isFocused}
        disabled={readOnly}
        showMic={false}
      />
    </div>
  {/if}

  <RawMarkdownEditor
    bind:this={rawEditorRef}
    value={liveBinding ? liveRawValue : value}
    onValueChange={() => scheduleEmit(liveBinding ? applyRawToLive : onValueChange)}
    onFocus={() => announceFocus(true)}
    onBlur={() => announceFocus(false)}
    {readOnly}
    class={mode === "rich" ? "doc-mode-hidden" : ""}
  />

  {#if slashMenuOpen && slashCoords}
    <EditorSlashMenu
      commands={slashFiltered}
      selectedIndex={slashIndex}
      onSelect={handleSlashSelect}
      onHover={(i) => {
        slashIndex = i;
      }}
      anchorCoords={slashCoords}
    />
  {/if}

  {#if isEmbedPickerOpen}
    <WorkEmbedPicker
      choices={artifactChoices ?? []}
      onSelect={insertEmbed}
      onClose={() => {
        isEmbedPickerOpen = false;
        editorInstance?.commands.focus();
      }}
    />
  {/if}

  {#if mode === "rich"}
    <TableChrome
      editor={editorInstance}
      onMenu={(coords) => (tableMenuCoords = coords)}
    />
  {/if}

  {#if tableMenuCoords && editorInstance}
    <TableContextMenu
      editor={editorInstance}
      coords={tableMenuCoords}
      axis={tableMenuCoords.axis}
      onClose={() => (tableMenuCoords = null)}
    />
  {/if}

  {#if linkPopover}
    <EditorLinkPopover
      anchorCoords={linkPopover.coords}
      initialHref={linkPopover.initialHref}
      onSubmit={applyLink}
      onCancel={closeLinkPopover}
    />
  {/if}

  {#if linkPreview}
    <EditorLinkPreview
      anchorCoords={linkPreview.coords}
      href={linkPreview.href}
      isVideo={linkPreview.isVideo}
      onOpen={openPreviewLink}
      onEdit={editPreviewLink}
      onRemove={removePreviewLink}
      onClose={() => (linkPreview = null)}
    />
  {/if}

  {#if viewing}
    <MediaFileModal request={viewing} onclose={() => (viewing = null)} />
  {/if}
</div>
