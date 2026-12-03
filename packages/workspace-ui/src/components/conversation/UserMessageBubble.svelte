<script lang="ts">
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { fly } from "svelte/transition";
  import { parseReviewCommentMessageSegments } from "@solus/contracts/review-comment";
  import ReviewCommentCard from "./ReviewCommentCard.svelte";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import TranscriptTable from "./TranscriptTable.svelte";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownList from "./MarkdownList.svelte";
  import MarkdownBlockquote from "./MarkdownBlockquote.svelte";
  import MarkdownText from "./MarkdownText.svelte";
  import MessageHoverRail from "./MessageHoverRail.svelte";
  import SenderPrompt from "./SenderPrompt.svelte";
  import TurnAuthorLabel from "../presence/TurnAuthorLabel.svelte";
  import MarkChip from "../browser/MarkChip.svelte";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { browserMarkChips } from "../../lib/browser-annotation";
  import { parseAnnotationAttachmentId } from "../browser/lib/annotation-attachment";
  import CodeSpan from "../ui/CodeSpan.svelte";
  import {
    Download as DownloadIcon,
    Image as ImageIcon,
  } from "@lucide/svelte";
  import { getSurfaceContext, runtime } from "../../contexts";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { hostImageSources } from "./lib/host-image-src.svelte";
  import { HostVideoPlayer } from "../ui/video-player";
  import { isVideoAttachment, videoAttachmentPath } from "../../lib/video-attachment";
  import { requestFilePreview } from "../../lib/filePreview";
  import { portal } from "../portal";
  import { formatMessageTime } from "../../lib/sessionUtils";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { formatWaited } from "./lib/queued-prompts";
  import { shouldCollapseUserMessage } from "./lib/user-message";
  import { collageCell, fileCardDetail, userMessageLayout } from "./lib/user-message-layout";
  import type { UserBurst } from "./lib/user-burst";
  import { attachmentLabel } from "../../lib/attachment-label";
  import { clipboardAttachmentRefs } from "@solus/client-core/attachment-clipboard";
  import { writeAttachmentClipboard } from "../../lib/attachment-clipboard";
  import { fileDrag } from "../../lib/file-drag";
  import { attachmentDownloadName, downloadHostFile } from "./lib/attachment-download";
  import { resolveHostMediaUrl } from "../../lib/host-media-url.svelte";
  import { toasts } from "../../lib/toasts";
  import type { Message, OutboundPromptState } from "@solus/contracts/types";
  import type { User } from "@solus/contracts/user";
  import type { Snippet } from "svelte";
  import { runHost } from "../../contexts/workspace/run-location";

  // `rawtext` is the leaf: a `text` token in a tight list item carries inline
  // children (code, bold), and an override there would print them as source.
  const markdownRenderers = { table: TranscriptTable, link: MarkdownLink, codespan: CodeSpan, rawtext: MarkdownText, list: MarkdownList, blockquote: MarkdownBlockquote };

  interface Props {
    message?: Message;
    content?: string;
    attachments?: Message['attachments'];
    deliveryState?: 'sent' | OutboundPromptState;
    /** Rewrite a held prompt in place, keeping its slot in the queue. */
    onEditSubmit?: (text: string) => void;
    /** More controls for a held prompt, drawn in the same hover row as Remove. */
    actions?: Snippet;
    /** The conversation this bubble belongs to. Image attachments resolve
     *  against its run host, which is not always the focused one. */
    tabId?: string;
    /** Who wrote a held prompt, as the host named them. A sent message carries
     *  its author on the message itself. */
    author?: User;
    /** The guest whose suggestion a held prompt is; a sent message carries it on the message itself. */
    suggestedBy?: User;
    /** A sent prompt's place in a burst of one person's messages. */
    burst?: UserBurst;
  }
  let { message, content, attachments, deliveryState = 'sent', onEditSubmit, actions, tabId, author, suggestedBy, burst }: Props = $props();

  // A transcript read as a cloud record (the console) has no workspace: its
  // attachments stay on the runner, and the routes below have nowhere to open.
  const session = getSurfaceContext().workspace;
  const attachmentTabId = $derived(tabId ?? session?.focusedChatTabId ?? session?.activeTabId ?? "");

  const text = $derived(content ?? message?.content ?? "");
  const reviewSegments = $derived(parseReviewCommentMessageSegments(text));
  const isPending = $derived(deliveryState !== 'sent');
  // Sent by another agent or an automation, not a person: it folds to one
  // line. A background command's or a pull request watch's wake is a host
  // notice row (`HostNoticeRow`), never a bubble.
  const sender = $derived(message?.sender);
  const hasControls = $derived(isPending && (!!onEditSubmit || !!actions));
  const canCollapse = $derived(!isPending && !sender && shouldCollapseUserMessage(text));
  // The wait is only worth stating on the bubble that actually served it.
  const waitedLabel = $derived(
    message?.queuedWaitMs
      ? `sent ${formatMessageTime(message.timestamp)} · waited ${formatWaited(message.queuedWaitMs)}`
      : '',
  );

  let isEditing = $state(false);
  let isExpanded = $state(false);
  let draft = $state("");
  let editEl = $state<HTMLTextAreaElement | null>(null);

  function startEdit() {
    draft = text;
    isEditing = true;
  }

  /** Saves the draft. A blur saves too, but leaves focus where the user put it. */
  function commitEdit(refocus = true) {
    if (!isEditing) return;
    const next = draft.trim();
    isEditing = false;
    if (next && next !== text) onEditSubmit?.(next);
    if (refocus) requestInputFocus();
  }

  function cancelEdit() {
    isEditing = false;
    requestInputFocus();
  }

  function handleEditKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelEdit();
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      commitEdit();
    }
  }

  $effect(() => {
    if (isEditing) editEl?.focus();
  });

  const allAttachments = $derived(attachments ?? message?.attachments);
  // A browser annotation is neither a pasted image nor a file: it is a set of
  // marks, and it says everything it has to say as its own chips. It is held out
  // of both generic rows, where its capture would land as a 4rem square crop of
  // a whole page.
  const annotationAttachments = $derived(
    allAttachments?.filter((a) => a.type === 'design-selection') ?? [],
  );
  // Sent, a mark stops being a control and becomes a reference: it still names
  // the pin the agent's reply names back, and it is the way to the page it was
  // made on.
  const sentMarks = $derived(
    annotationAttachments.flatMap((a) => {
      const marks = a.designData?.browserMarks ?? [];
      return browserMarkChips(a).map((chip, i) => ({
        chip,
        mark: marks[i]!,
        attachmentId: a.id,
        pageURL: a.designData?.pageURL,
      }));
    }),
  );
  /** A long row of chips buries the words it belongs to, so past three the row
   *  shows two and says how many more — and expands in place. */
  let marksExpanded = $state(false);
  const visibleMarks = $derived(
    sentMarks.length > 3 && !marksExpanded ? sentMarks.slice(0, 2) : sentMarks,
  );
  const hiddenMarkCount = $derived(sentMarks.length - visibleMarks.length);

  /** The page a sent mark points at, when it is still open. A mark outlives its
   *  page, and the way back only exists while there is something to go back to.
   *  The page goes back to where the mark was made and draws it there. */
  function openMarkPage(sent: (typeof sentMarks)[number]) {
    const page = parseAnnotationAttachmentId(sent.attachmentId);
    if (!page) return;
    session?.openRoute(
      { name: "browser", params: { browserPageId: page.browserPageId, serverId: page.serverId } },
      { via: "click" },
    );
    // The page is open either way; a reveal that fails leaves the reader on it.
    void browserStore
      .revealMark(browserStore.keyOf(page.serverId, page.browserPageId), sent.pageURL, sent.mark)
      .catch(() => {});
  }
  function markPageIsOpen(attachmentId: string): boolean {
    const page = parseAnnotationAttachmentId(attachmentId);
    if (!page) return false;
    return browserStore.pages.has(browserStore.keyOf(page.serverId, page.browserPageId));
  }

  // An image is an image whether this client holds its bytes or only the host
  // path — the composing client has a `dataUrl`, everyone else resolves one.
  const imageAttachments = $derived(
    allAttachments?.filter(
      (a) => a.type !== 'design-selection' && (a.dataUrl || a.hostPath) && a.type !== 'file',
    ) ?? [],
  );
  // A video plays in place. It is a `file`, so it is held out of the file row.
  const videoAttachments = $derived(
    allAttachments?.filter((a) => isVideoAttachment(a) && !!videoAttachmentPath(a)) ?? [],
  );
  const fileAttachments = $derived(
    allAttachments?.filter(
      (a) => a.type !== 'design-selection'
        && (!(a.dataUrl || a.hostPath) || a.type === 'file')
        && !videoAttachments.includes(a),
    ) ?? [],
  );
  const layout = $derived(userMessageLayout({
    hasText: !!text,
    imageCount: imageAttachments.length,
    videoCount: videoAttachments.length,
    fileCount: fileAttachments.length,
  }));
  const imageServerId = $derived(
    runHost(session?.sessionFor(attachmentTabId)?.run) ?? LOCAL_SERVER_ID,
  );
  function imageHost(attachment: NonNullable<Message['attachments']>[number]): string {
    return attachment.hostServerId ?? imageServerId;
  }
  $effect(() => {
    if (!session) return;
    for (const attachment of imageAttachments) {
      if (attachment.dataUrl || !attachment.hostPath) continue;
      const serverId = imageHost(attachment);
      hostImageSources.request({
        hostPath: attachment.hostPath,
        serverId,
        origin: serverConnections.httpOriginFor(serverId),
        api: serverConnections.apiFor(serverId),
        ctx: session.ctxFor(attachmentTabId),
      });
    }
  });
  function imageSrc(attachment: NonNullable<Message['attachments']>[number]): string | null {
    if (attachment.dataUrl) return attachment.dataUrl;
    if (!attachment.hostPath) return null;
    const state = hostImageSources.stateFor(imageHost(attachment), attachment.hostPath);
    return state.status === 'ready' ? state.url : null;
  }
  /** A file the host holds can be downloaded; one only this client holds cannot. */
  function canDownload(attachment: NonNullable<Message['attachments']>[number]): boolean {
    return !isPending && !!session && !!videoAttachmentPath(attachment);
  }
  function dragSource(attachment: NonNullable<Message['attachments']>[number]) {
    const path = videoAttachmentPath(attachment);
    return canDownload(attachment) && path
      ? { serverId: imageHost(attachment), path, name: attachmentDownloadName(attachment), ctx: session?.ctxFor(attachmentTabId) }
      : null;
  }

  async function download(attachment: NonNullable<Message['attachments']>[number]) {
    const fileName = attachmentDownloadName(attachment);
    try {
      await downloadHostFile(
        { serverId: imageHost(attachment), path: videoAttachmentPath(attachment)!, ctx: session?.ctxFor(attachmentTabId) },
        fileName,
      );
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : `Couldn't download ${fileName}`);
    }
  }

  // Sent without words, a message's media is what there is to copy: the
  // composer attaches the same host files again from the copy.
  const copyRefs = $derived(
    !text && !isPending && allAttachments
      ? clipboardAttachmentRefs(allAttachments, videoAttachmentPath, imageHost, (serverId) => serverConnections.diagnosticsFor(serverId).installationId)
      : [],
  );
  async function copyMedia() {
    const lone = imageAttachments.length === 1 && copyRefs.length === 1 ? imageAttachments[0] : null;
    const imageUrl = lone?.dataUrl
      ? Promise.resolve(lone.dataUrl)
      : lone?.hostPath
        ? resolveHostMediaUrl({ serverId: imageHost(lone), path: lone.hostPath, ctx: session?.ctxFor(attachmentTabId) })
        : null;
    try {
      await writeAttachmentClipboard({
        refs: copyRefs,
        label: allAttachments?.filter((a) => a.type !== 'design-selection').map(attachmentLabel).join(", ") ?? "",
        imageUrl,
      });
    } catch (error) {
      toasts.error("Couldn't copy the attachments");
      throw error;
    }
  }

  let browserSrc = $state<string | null>(null);
  function videoRequest(attachment: NonNullable<Message['attachments']>[number]) {
    const path = videoAttachmentPath(attachment);
    if (!path) return null;
    return {
      serverId: imageHost(attachment),
      path,
      name: attachmentDownloadName(attachment),
      ctx: session?.ctxFor(attachmentTabId),
    };
  }


  // Only register the window listener while a browser is open — avoids
  // hundreds of global keydown handlers across all user messages and tabs.
  $effect(() => {
    if (!browserSrc) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") browserSrc = null;
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

</script>

{#snippet prose()}
  <div
    class="prose prose-user {isPending ? 'queued-message-prose opacity-[0.6]' : ''} {canCollapse && !isExpanded ? 'user-message-collapsed' : ''}"
    data-conversation-message-content
    data-conversation-message-id={message?.id}
  >
    {#each reviewSegments as segment}
      {#if segment.kind === "review-comment"}
        <ReviewCommentCard comment={segment.comment} {tabId} />
      {:else}
        <SvelteMarkdown
          source={segment.text}
          renderers={markdownRenderers}
          sanitizeUrl={markdownSanitizeUrl}
        />
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet queuedControls()}
  {#if onEditSubmit}
    <button
      type="button"
      onclick={startEdit}
      class="cursor-pointer text-transcript-meta text-(--solus-text-tertiary) transition-colors duration-100 hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) focus-visible:outline-none"
    >
      Edit
    </button>
  {/if}
  {@render actions?.()}
{/snippet}

{#snippet bubbleBody()}
  {#if sentMarks.length > 0}
    <!-- Above the prose with the other attachments, never inside it: the marks
         are what the whole message is about, not one clause of it. -->
    <div class="flex flex-wrap justify-end gap-1.5" style="max-width:85%">
      {#each visibleMarks as mark (mark.chip.id)}
        <MarkChip
          chip={mark.chip}
          sent
          onOpen={markPageIsOpen(mark.attachmentId)
            ? () => openMarkPage(mark)
            : undefined}
        />
      {/each}
      {#if hiddenMarkCount > 0}
        <button
          type="button"
          onclick={() => (marksExpanded = true)}
          class="text-chrome-shelf inline-flex h-6 shrink-0 items-center rounded-md border border-[color-mix(in_oklch,var(--foreground)_11%,transparent)] bg-card px-1.5 text-(--solus-text-tertiary) transition-colors hover:border-[color-mix(in_oklch,var(--primary)_55%,transparent)] hover:text-(--solus-text-primary) focus-visible:outline-none"
        >
          +{hiddenMarkCount} mark{hiddenMarkCount === 1 ? "" : "s"}
        </button>
      {/if}
    </div>
  {/if}

  {#if imageAttachments.length > 0}
    <!-- Pictures are a shape of their own above the words: one keeps its own
         aspect ratio at a fixed height, so the row does not grow when it
         loads; several share one rounded collage split by hairlines. -->
    <div
      class="grid max-w-[85%] {layout.images === 'collage'
 ? `w-80 gap-px overflow-hidden rounded-2xl bg-black/9 outline-1 -outline-offset-1 outline-border/60 shadow-xs dark:bg-white/12 ${imageAttachments.length === 2 ? 'auto-rows-[12rem] grid-cols-2' : imageAttachments.length === 3 ? 'auto-rows-[calc(6rem-0.5px)] grid-cols-[3fr_2fr]' : 'auto-rows-[6rem] grid-cols-2'}`
 : ''}"
    >
      {#each imageAttachments as a, i (i)}
        {@const src = imageSrc(a)}
        {@const cell = collageCell(imageAttachments.length, i)}
        <div
          class="overflow-hidden bg-(--solus-surface-primary) {cell.spansRows ? 'row-span-2' : ''} {cell.spansColumns ? 'col-span-2' : ''} {layout.images === 'lone'
 ? 'rounded-2xl outline-1 -outline-offset-1 outline-border/60 shadow-xs'
 : ''}"
        >
          {#if src}
            <button
              type="button"
              aria-label="Open {attachmentLabel(a) || 'image'}"
              onclick={() => (browserSrc = src)}
              class="block size-full cursor-zoom-in"
            >
              <img
                {src}
                alt={a.name}
                decoding="async"
                class="block object-cover {layout.images === 'lone' ? 'h-48 w-auto min-w-24 max-w-full' : 'size-full'}"
              />
            </button>
          {:else}
            <!-- The host holds these bytes; until its URL is minted (or if it
                 cannot be) the frame says so instead of showing a broken image. -->
            {@const failed = !!a.hostPath
              && hostImageSources.stateFor(imageHost(a), a.hostPath).status === 'failed'}
            <div
              title={failed ? `${a.name || 'Image'} is no longer available on this host` : a.name}
              class="flex items-center justify-center text-(--solus-text-tertiary) {layout.images === 'lone' ? 'h-48 w-64 max-w-full' : 'size-full'}"
            >
              <ImageIcon size={16} opacity={failed ? 0.5 : 0.3} />
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  {#if videoAttachments.length > 0}
    <div class="flex w-full flex-col items-end gap-1.5">
      {#each videoAttachments as a (a.id)}
        <!-- The same corners and inner edge as a picture. -->
        <div class="w-80 max-w-[85%] overflow-hidden rounded-2xl outline-[0.5px] -outline-offset-1 outline-black/20 dark:outline-white/20">
          <HostVideoPlayer request={videoRequest(a)} label={a.name} class="w-full" />
        </div>
      {/each}
    </div>
  {/if}

  {#if layout.files === 'chips'}
    <div class="flex gap-1.5 flex-wrap justify-end" style="max-width:85%">
      {#each fileAttachments as a, i (i)}
        <button
          type="button"
          use:fileDrag={() => dragSource(a)}
          onclick={() => requestFilePreview({
            path: a.path,
            tabId: session?.focusedChatTabId ?? session?.activeTabId ?? "",
          })}
          class="flex items-center gap-1.5 bg-(--solus-surface-primary) border border-(--solus-surface-secondary)"
          style="border-radius:0.625rem;padding:0.25rem 0.5rem;max-width:11.25rem"
        >
          <span class="flex-shrink-0 text-(--solus-text-tertiary)">
            <FileIcon path={a.name} size={13} />
          </span>
          <span class="text-xs font-medium truncate text-(--solus-text-secondary)" style="min-width:0">
            {attachmentLabel(a)}
          </span>
        </button>
      {/each}
    </div>
  {:else if layout.files === 'cards'}
    <!-- Sent without words, a file is the message: a card, not a bubble
         around its name. The click opens the same preview a chip does. -->
    <div class="flex w-full flex-col items-end gap-1.5">
      {#each fileAttachments as a, i (i)}
        <div
          class="flex w-72 max-w-[85%] min-w-0 items-center gap-1 overflow-hidden rounded-2xl border border-(--solus-surface-secondary) bg-card pr-1.5"
        >
          <button
            type="button"
            use:fileDrag={() => dragSource(a)}
            aria-label="Open {attachmentLabel(a)}"
            onclick={() => requestFilePreview({
              path: a.path,
              tabId: session?.focusedChatTabId ?? session?.activeTabId ?? "",
            })}
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 overflow-hidden rounded-[0.9375rem] p-2.5 text-left transition-colors duration-100 hover:bg-(--solus-surface-primary) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--solus-accent-border-medium)"
          >
            <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-(--solus-surface-primary) text-(--solus-text-tertiary)">
              <FileIcon path={a.name} size={20} />
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate text-sm font-medium text-(--solus-text-primary)">{attachmentLabel(a)}</span>
              <span class="truncate text-xs text-(--solus-text-tertiary)">{fileCardDetail(a, deliveryState)}</span>
            </span>
          </button>
          {#if canDownload(a)}
            <button
              type="button"
              aria-label="Download {attachmentDownloadName(a)}"
              title="Download"
              onclick={() => download(a)}
              class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--solus-text-tertiary) transition-colors duration-100 hover:bg-(--solus-surface-primary) hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) focus-visible:outline-2 focus-visible:outline-(--solus-accent-border-medium) pointer-coarse:tap-area"
            >
              <DownloadIcon size={16} aria-hidden="true" />
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  {#if text}
    <!-- Three shapes, no hue: a 2% fill means a person typed it, a hairline
         card folded to one line means an agent or automation sent it, and a
         fill plus an outline means it exists but hasn't gone out yet. -->
    <div class="flex w-full items-center justify-end gap-2">
      <!-- Owns hover and focus for the bubble and the controls that hang beside
           it, so the pointer can travel from one to the other. A held prompt's
           bubble leaves room on its left for those controls. -->
      <div
        class="group/bubble relative max-w-[41.25rem] {isEditing ? 'w-full' : ''} {hasControls
 ? 'pointer-fine:max-w-[min(41.25rem,calc(100%-8rem))]'
 : ''}"
      >
      <!-- A held prompt is its own focusable region: its controls only paint on
           hover, so focus is what keeps them reachable from the keyboard. The
           tabindex is the point of the pattern, not an oversight. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        data-slot="user-message"
        data-delivery={deliveryState}
        role={hasControls ? "group" : undefined}
        aria-label={hasControls ? "Queued prompt" : undefined}
        tabindex={hasControls ? 0 : undefined}
        class="relative overflow-hidden outline-none {hasControls
 ? actions ? 'min-w-[10rem]' : 'min-w-[8.5rem]'
 : 'min-w-0'} {layout.bubbleMeetsMedia ? 'rounded-tr-md' : ''} {isPending
 ? 'queued-bubble rounded-[0.875rem] py-2 pr-3.5 pl-3'
 : sender
 ? 'rounded-2xl bg-card shadow-[shadow:var(--solus-tx-hairline)]'
 : 'rounded-2xl bg-[color-mix(in_oklch,var(--foreground)_5%,transparent)] px-3 pt-2.5 pb-2.5 dark:bg-[color-mix(in_oklch,var(--foreground)_2%,transparent)]'}"
      >
        {#if sender && message}
          <SenderPrompt {sender} messageId={message.id} {text} {tabId}>
            {#snippet body()}{@render prose()}{/snippet}
          </SenderPrompt>
        {:else}
        {#if !burst?.continuesBurst}
          <!-- Another person's prompt carries their name, held or sent; the
               reader's own do not. A burst names its author once. -->
          <TurnAuthorLabel author={author ?? message?.author} suggestedBy={suggestedBy ?? message?.suggestedBy} serverId={imageServerId} />
        {/if}
        {#if isEditing}
          <!-- Editing keeps the prompt's slot in the queue, so it stays inside
               the bubble that owns it rather than travelling to the composer. -->
          <!-- Takes the bubble's full width and grows with its text, so a long
               prompt is read whole while it is edited, in the queued type. -->
          <textarea
            bind:this={editEl}
            bind:value={draft}
            onkeydown={handleEditKeydown}
            onblur={() => commitEdit(false)}
            aria-label="Edit queued prompt"
            rows={Math.min(8, draft.split("\n").length + 1)}
            class="block max-h-[12lh] w-full resize-none bg-transparent field-sizing-content {isPending ? 'text-transcript-card leading-(--text-transcript-card--line-height)' : 'text-sm leading-[1.55]'} text-(--solus-text-primary) outline-none"
          ></textarea>
          <!-- Enter and Escape have buttons too: a phone has no Escape key.
               They keep focus on press, so the textarea's blur does not save
               before Cancel can run. -->
          <div
            class="mt-2 flex items-center gap-2.5 border-t border-[color-mix(in_oklch,var(--foreground)_8%,transparent)] pt-1.5"
          >
            <span class="text-transcript-meta text-(--solus-text-tertiary) pointer-coarse:hidden">
              Enter to save · Esc to cancel
            </span>
            <span class="flex-1"></span>
            <button
              type="button"
              onmousedown={(e) => e.preventDefault()}
              onclick={cancelEdit}
              class="cursor-pointer text-transcript-meta text-(--solus-text-tertiary) transition-colors duration-100 hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) focus-visible:outline-none"
            >
              Cancel
            </button>
            <button
              type="button"
              onmousedown={(e) => e.preventDefault()}
              onclick={() => commitEdit()}
              class="cursor-pointer text-transcript-meta font-medium text-(--solus-text-primary) transition-opacity duration-100 hover:opacity-80 focus-visible:underline focus-visible:outline-none"
            >
              Save
            </button>
          </div>
        {:else}
          <div class="relative">
            {@render prose()}
          </div>
          {#if canCollapse}
            <button
              type="button"
              aria-expanded={isExpanded}
              onclick={() => (isExpanded = !isExpanded)}
              class="mt-0.5 flex min-h-10 w-full cursor-pointer items-center justify-end text-xs font-medium text-(--solus-text-tertiary) transition-[color,transform] duration-100 hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) focus-visible:outline-none active:scale-[0.96]"
            >
              {isExpanded ? "Show less" : "Read more"}
            </button>
          {/if}
        {/if}
        {#if hasControls && !isEditing}
          <!-- A hand has no hover, so on touch the controls are always in the
               bubble: it is that tall from the start and never moves. The
               bubble's min-width stops them clipping under a short prompt. -->
          <div
            class="mt-2 hidden items-center gap-2.5 border-t border-[color-mix(in_oklch,var(--foreground)_8%,transparent)] pt-1.5 pointer-coarse:flex"
          >
            {@render queuedControls()}
          </div>
        {/if}
        {/if}
      </div>
      {#if hasControls && !isEditing}
        <!-- With a pointer, the controls hang in the empty space on the
             bubble's left and paint on hover or focus. They take no room, so
             reaching for them does not move the bubble or what is under it.
             The right padding bridges the gap, so hover holds on the way over. -->
        <div
          class="pointer-events-none absolute right-full bottom-0 flex items-center gap-2.5 py-1.5 pr-2.5 whitespace-nowrap opacity-0 transition-opacity duration-150 ease-out group-hover/bubble:pointer-events-auto group-hover/bubble:opacity-100 group-focus-within/bubble:pointer-events-auto group-focus-within/bubble:opacity-100 pointer-coarse:hidden"
        >
          {@render queuedControls()}
        </div>
      {/if}
      </div>
    </div>
    {#if waitedLabel}
      <!-- The wait is over, so the caption is a fact, not a countdown. -->
      <div class="mt-1.5 flex justify-end text-xs text-(--muted-foreground)">
        {waitedLabel}
      </div>
    {/if}
  {/if}

  {#if browserSrc}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      data-solus-ui
      use:portal={document.body}
      onclick={() => (browserSrc = null)}
      transition:fly={{ duration: 150 }}
      style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;cursor:zoom-out"
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <img
        src={browserSrc}
        onclick={(e) => e.stopPropagation()}
        style="max-width:90vw;max-height:90vh;border-radius:1rem;object-fit:contain;cursor:default;box-shadow:0 0.5rem 2.5rem rgba(0,0,0,0.6)"
        alt="browser"
      />
    </div>
  {/if}
{/snippet}

<!-- The rail hangs in the message's outer margin and aligns with the bottom of
     the bubble. The heavy body retains its off-screen rendering optimization.
     A sent prompt has no entrance motion: it lands at the end the view just
     scrolled to, and a slide-in read as the transcript bouncing on every send. -->
<div
  data-testid="user-message"
  data-nav-msg-id={message?.id}
  class="cv-rail-host relative"
>
  <!-- A held message has nothing worth copying yet and states its own time in
       the caption, so it gets no rail. -->
  {#if runtime.hasKeyboardPointer && !isPending}
    <MessageHoverRail
      timestamp={message?.timestamp}
      {text}
      side="right"
      onCopy={copyRefs.length > 0 ? copyMedia : undefined}
    />
  {/if}
  <!-- Held prompts stack as one block at 6px, not as separate messages: the
       queue is a single object in the transcript, and its group caption has to
       sit flush under the last bubble. -->
  <div
    class="user-cv-body flex flex-col items-end gap-1.5 {isPending
 ? 'py-[0.1875rem]'
 : burst?.continuesBurst ? 'pb-1.5' : 'pt-4 pb-1.5'}"
  >
    {@render bubbleBody()}
  </div>
</div>

<style>
  /* Typed but held: a 3.5% fill under a hairline ring, a step quieter than a
     sent prompt's text. */
  .queued-bubble {
    background: color-mix(in oklch, var(--foreground) 3.5%, transparent);
    box-shadow: inset 0 0 0 0.03125rem
      color-mix(in oklch, var(--foreground) 10%, transparent);
  }

  .queued-bubble:hover,
  .queued-bubble:focus-within {
    box-shadow: inset 0 0 0 0.03125rem
      color-mix(in oklch, var(--foreground) 18%, transparent);
  }
  .queued-bubble:hover :global(.prose-user),
  .queued-bubble:focus-within :global(.prose-user) {
    opacity: 0.75;
  }

  /* A held prompt is session state, not settled transcript prose. Keep it on
     the card rung. */
  :global(.queued-message-prose),
  :global(.queued-message-prose h1),
  :global(.queued-message-prose h2),
  :global(.queued-message-prose h3),
  :global(.queued-message-prose h4) {
    font-size: var(--text-transcript-card);
    line-height: var(--text-transcript-card--line-height);
  }

  .user-cv-body {
    content-visibility: auto;
    contain-intrinsic-size: auto 3rem;
  }

  .user-message-collapsed {
    max-height: 13rem;
    overflow: hidden;
    mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent);
  }

</style>
