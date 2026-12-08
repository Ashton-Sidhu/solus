<script lang="ts">
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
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
  import { requestFilePreview, type FilePreviewRequest } from "../../lib/filePreview";
  import MediaFileModal from "../files/MediaFileModal.svelte";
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

  const markdownRenderers = { table: TranscriptTable, link: MarkdownLink, codespan: CodeSpan, rawtext: MarkdownText, list: MarkdownList, blockquote: MarkdownBlockquote };

  interface Props {
    message?: Message;
    content?: string;
    attachments?: Message['attachments'];
    deliveryState?: 'sent' | OutboundPromptState;
    onEditSubmit?: (text: string) => void;
    actions?: Snippet;
    tabId?: string;
    author?: User;
    suggestedBy?: User;
    burst?: UserBurst;
  }
  let { message, content, attachments, deliveryState = 'sent', onEditSubmit, actions, tabId, author, suggestedBy, burst }: Props = $props();

  const session = getSurfaceContext().workspace;
  const attachmentTabId = $derived(tabId ?? session?.focusedChatTabId ?? session?.activeTabId ?? "");

  const text = $derived(content ?? message?.content ?? "");
  const reviewSegments = $derived(parseReviewCommentMessageSegments(text));
  const isPending = $derived(deliveryState !== 'sent');
  const sender = $derived(message?.sender);
  const hasControls = $derived(isPending && (!!onEditSubmit || !!actions));
  const canCollapse = $derived(!isPending && !sender && shouldCollapseUserMessage(text));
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
  const annotationAttachments = $derived(
    allAttachments?.filter((a) => a.type === 'design-selection') ?? [],
  );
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
  let marksExpanded = $state(false);
  const visibleMarks = $derived(
    sentMarks.length > 3 && !marksExpanded ? sentMarks.slice(0, 2) : sentMarks,
  );
  const hiddenMarkCount = $derived(sentMarks.length - visibleMarks.length);

  function openMarkPage(sent: (typeof sentMarks)[number]) {
    const page = parseAnnotationAttachmentId(sent.attachmentId);
    if (!page) return;
    session?.openRoute(
      { name: "browser", params: { browserPageId: page.browserPageId, serverId: page.serverId } },
      { via: "click" },
    );
    void browserStore
      .revealMark(browserStore.keyOf(page.serverId, page.browserPageId), sent.pageURL, sent.mark)
      .catch(() => {});
  }
  function markPageIsOpen(attachmentId: string): boolean {
    const page = parseAnnotationAttachmentId(attachmentId);
    if (!page) return false;
    return browserStore.pages.has(browserStore.keyOf(page.serverId, page.browserPageId));
  }

  const imageAttachments = $derived(
    allAttachments?.filter(
      (a) => a.type !== 'design-selection' && (a.dataUrl || a.hostPath) && a.type !== 'file',
    ) ?? [],
  );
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
  function canDownload(attachment: NonNullable<Message['attachments']>[number]): boolean {
    return !isPending && !!session && !!videoAttachmentPath(attachment);
  }
  function dragSource(attachment: NonNullable<Message['attachments']>[number]) {
    if (!isPending && attachment.type === "image" && attachment.dataUrl && !attachment.hostPath) {
      return { imageUrl: attachment.dataUrl, name: attachment.name || undefined };
    }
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

  let imagePreview = $state<FilePreviewRequest | null>(null);
  function openImage(attachment: NonNullable<Message['attachments']>[number]) {
    const serverId = imageHost(attachment);
    const path = attachment.dataUrl ?? attachment.hostPath;
    if (!path) return;
    const imageNames = new Map<string, string>();
    for (const image of imageAttachments) {
      const href = image.dataUrl ?? image.hostPath;
      if (href && (image.dataUrl || imageHost(image) === serverId)) {
        imageNames.set(href, attachmentDownloadName(image));
      }
    }
    imagePreview = {
      path,
      mediaKind: "image",
      gallery: [...imageNames.keys()],
      imageNames,
      tabId: attachmentTabId,
      source: { serverId, ctx: session?.ctxFor(attachmentTabId) },
    };
  }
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
              onclick={() => openImage(a)}
              class="block size-full cursor-zoom-in"
            >
              <img
                use:fileDrag={() => dragSource(a)}
                {src}
                alt={a.name}
                width={a.width}
                height={a.height}
                decoding="async"
                class="block object-cover {layout.images === 'lone' ? 'h-48 w-auto min-w-24 max-w-full' : 'size-full'}"
              />
            </button>
          {:else}
            {@const failed = !!a.hostPath
              && hostImageSources.stateFor(imageHost(a), a.hostPath).status === 'failed'}
            <div
              title={failed ? `${a.name || 'Image'} is no longer available on this host` : a.name}
              style:aspect-ratio={layout.images === 'lone' && a.width && a.height ? `${a.width} / ${a.height}` : undefined}
              class="flex items-center justify-center text-(--solus-text-tertiary) {layout.images !== 'lone' ? 'size-full' : a.width && a.height ? 'h-48 min-w-24 max-w-full' : 'h-48 w-64 max-w-full'}"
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
    <div class="flex w-full items-center justify-end gap-2">
      <div
        class="group/bubble relative max-w-[41.25rem] {isEditing ? 'w-full' : ''} {hasControls
 ? 'pointer-fine:max-w-[min(41.25rem,calc(100%-8rem))]'
 : ''}"
      >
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
          <TurnAuthorLabel author={author ?? message?.author} suggestedBy={suggestedBy ?? message?.suggestedBy} serverId={imageServerId} />
        {/if}
        {#if isEditing}

          <textarea
            bind:this={editEl}
            bind:value={draft}
            onkeydown={handleEditKeydown}
            onblur={() => commitEdit(false)}
            aria-label="Edit queued prompt"
            rows={Math.min(8, draft.split("\n").length + 1)}
            class="block max-h-[12lh] w-full resize-none bg-transparent field-sizing-content {isPending ? 'text-transcript-card leading-(--text-transcript-card--line-height)' : 'text-sm leading-[1.55]'} text-(--solus-text-primary) outline-none"
          ></textarea>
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
          <div
            class="mt-2 hidden items-center gap-2.5 border-t border-[color-mix(in_oklch,var(--foreground)_8%,transparent)] pt-1.5 pointer-coarse:flex"
          >
            {@render queuedControls()}
          </div>
        {/if}
        {/if}
      </div>
      {#if hasControls && !isEditing}
        <div
          class="pointer-events-none absolute right-full bottom-0 flex items-center gap-2.5 py-1.5 pr-2.5 whitespace-nowrap opacity-0 transition-opacity duration-150 ease-out group-hover/bubble:pointer-events-auto group-hover/bubble:opacity-100 group-focus-within/bubble:pointer-events-auto group-focus-within/bubble:opacity-100 pointer-coarse:hidden"
        >
          {@render queuedControls()}
        </div>
      {/if}
      </div>
    </div>
    {#if waitedLabel}
      <div class="mt-1.5 flex justify-end text-xs text-(--muted-foreground)">
        {waitedLabel}
      </div>
    {/if}
  {/if}

  {#if imagePreview}
    <MediaFileModal request={imagePreview} onclose={() => (imagePreview = null)} />
  {/if}
{/snippet}

<div
  data-testid="user-message"
  data-nav-msg-id={message?.id}
  class="cv-rail-host relative"
>
  {#if runtime.hasKeyboardPointer && !isPending}
    <MessageHoverRail
      timestamp={message?.timestamp}
      {text}
      side="right"
      onCopy={copyRefs.length > 0 ? copyMedia : undefined}
    />
  {/if}
  <div
    class="flex flex-col items-end gap-1.5 {isPending
 ? 'py-[0.1875rem]'
 : burst?.continuesBurst ? 'pb-1.5' : 'pt-4 pb-1.5'}"
  >
    {@render bubbleBody()}
  </div>
</div>

<style>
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

  :global(.queued-message-prose),
  :global(.queued-message-prose h1),
  :global(.queued-message-prose h2),
  :global(.queued-message-prose h3),
  :global(.queued-message-prose h4) {
    font-size: var(--text-transcript-card);
    line-height: var(--text-transcript-card--line-height);
  }

  .user-message-collapsed {
    max-height: 13rem;
    overflow: hidden;
    mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent);
  }

</style>
