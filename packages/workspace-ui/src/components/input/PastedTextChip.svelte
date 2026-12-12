<script lang="ts">
  import {
    X as XIcon,
    ClipboardType as ClipboardTypeIcon,
    LoaderCircle as LoaderCircleIcon,
    RotateCw as RotateCwIcon,
  } from "@lucide/svelte";
  import type { Attachment } from "@solus/contracts/types";
  import { fileDrag } from "../../lib/file-drag";
  import { requestFilePreview } from "../../lib/filePreview";
  import type { HostMediaRequest } from "../../lib/host-media-url.svelte";
  import { isMac } from "../../lib/keybindings/match";
  import { attachmentDownloadName } from "../conversation/lib/attachment-download";
  import { Button } from "../ui/button";
  import CopyButton from "../ui/CopyButton.svelte";
  import * as Popover from "../ui/popover";
  import { attachmentUploads } from "./lib/attachment-uploads.svelte";
  import { excerptPastedText, pastedTextExtent } from "./lib/pasted-text";
  import { pastedTexts } from "./lib/pasted-texts.svelte";

  interface Props {
    attachment: Attachment;
    label: string;
    tabId?: string;
    host: Pick<HostMediaRequest, "serverId" | "ctx">;
    onRemove: () => void;
    onInsert?: (text: string) => void;
    onClosePreview?: () => void;
  }

  let { attachment, label, tabId, host, onRemove, onInsert, onClosePreview }: Props = $props();

  let isOpen = $state(false);
  let loadError = $state("");
  let insertButton = $state<HTMLElement | null>(null);
  let contentEl = $state<HTMLElement | null>(null);

  const upload = $derived(attachmentUploads.stateFor(attachment.id));
  const text = $derived(pastedTexts.textFor(attachment.id));
  const summary = $derived(pastedTexts.summaryFor(attachment.id));
  const extent = $derived(pastedTextExtent(summary, attachment.size));
  const excerpt = $derived(isOpen && text !== undefined ? excerptPastedText(text) : null);

  async function loadText() {
    loadError = "";
    try {
      await pastedTexts.load(attachment, host);
    } catch (error) {
      loadError = error instanceof Error ? error.message : "The host did not answer.";
    }
  }

  function openFile() {
    isOpen = false;
    requestFilePreview({ path: attachment.hostPath ?? attachment.path, tabId });
  }

  function restoreFocus(event: Event) {
    event.preventDefault();
    const focused = contentEl?.ownerDocument.activeElement ?? document.activeElement;
    if (!focused || focused === focused.ownerDocument.body || contentEl?.contains(focused)) onClosePreview?.();
  }
</script>

<div
  class="flex h-[1.875rem] max-w-full min-w-0 items-center gap-1.5 rounded-lg border-[0.5px] border-(--solus-container-border) bg-(--solus-input-pill-bg) pr-1.5 pl-2 text-workspace-chrome text-(--solus-text-secondary)"
>
  <Popover.Root
    bind:open={isOpen}
    onOpenChange={(open) => {
      if (open && text === undefined) void loadText();
    }}
  >
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          use:fileDrag={() => {
            const path = attachment.hostPath;
            return path && !upload
              ? { ...host, serverId: attachment.hostServerId ?? host.serverId, path, name: attachmentDownloadName(attachment) }
              : null;
          }}
          aria-label="Preview {[label, summary?.firstLine, extent].filter(Boolean).join(', ')}{upload?.status === 'failed' ? `. ${upload.message}` : ''}"
          aria-busy={upload?.status === "uploading"}
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md focus-visible:ring-1 focus-visible:ring-(--solus-accent) focus-visible:outline-none"
        >
          <span class="shrink-0 {upload?.status === 'failed' ? 'text-(--destructive)' : 'text-(--solus-text-tertiary)'}">
            {#if upload?.status === "uploading"}<LoaderCircleIcon size={14} class="motion-safe:animate-spin" />
            {:else if upload?.status === "failed"}<RotateCwIcon size={14} />
            {:else}<ClipboardTypeIcon size={14} />{/if}
          </span>
          <span class="max-w-[14rem] min-w-0 truncate">{summary?.firstLine || label}</span>
          {#if extent}
            <span class="shrink-0 text-(--solus-text-tertiary) tabular-nums">{extent}</span>
          {/if}
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      bind:ref={contentEl}
      side="top"
      align="start"
      sideOffset={8}
      collisionPadding={8}
      role="dialog"
      aria-label="{label} preview"
      onOpenAutoFocus={(event) => {
        if (!insertButton) return;
        event.preventDefault();
        insertButton.focus();
      }}
      onCloseAutoFocus={restoreFocus}
      class="w-[min(36rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-2xl border-[0.0313rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-0 text-(--solus-text-secondary) shadow-[shadow:var(--solus-popover-shadow)] ring-0"
    >
      <div class="flex items-center gap-2 py-2 pr-2 pl-3.5">
        <span class="font-medium text-(--solus-text-primary)">{label}</span>
        <span class="min-w-0 flex-1 truncate text-(--solus-text-tertiary) tabular-nums">{extent}</span>
        {#if text !== undefined}
          <CopyButton {text} title="Copy pasted text" iconOnly refocusInput={false} />
        {/if}
      </div>

      {#if upload?.status === "failed"}
        <div role="alert" class="flex items-center gap-2 px-3.5 pb-2 text-xs text-(--destructive)">
          <span class="min-w-0 flex-1">{upload.message}</span>
          <Button size="xs" variant="outline" onclick={() => attachmentUploads.retry(attachment.id)}>Retry</Button>
        </div>
      {/if}

      <div class="max-h-[min(20rem,45vh)] overflow-auto border-y border-(--solus-container-border) px-3.5 py-2.5">
        {#if excerpt}
          <pre class="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-(--solus-text-primary) select-text">{excerpt.text}</pre>
          {#if excerpt.isCut}
            <p class="pt-2 text-xs text-(--solus-text-tertiary)">Only the start of the text shows here.</p>
          {/if}
        {:else if loadError}
          <div role="alert" class="flex items-center gap-2 text-xs">
            <span class="min-w-0 flex-1">Could not read the pasted text. {loadError}</span>
            <Button size="xs" variant="outline" onclick={loadText}>Retry</Button>
          </div>
        {:else}
          <p role="status" class="text-xs text-(--solus-text-tertiary)">Reading the pasted text…</p>
        {/if}
      </div>

      <div class="flex items-center gap-1.5 py-2 pr-2 pl-3.5">
        <span class="min-w-0 flex-1 truncate text-xs text-(--solus-text-tertiary) pointer-coarse:invisible">
          {#if onInsert}{isMac ? "⇧⌘V" : "Ctrl+Shift+V"} pastes as text{/if}
        </span>
        <Button size="sm" variant="ghost" disabled={!attachment.hostPath} onclick={openFile}>Open file</Button>
        {#if onInsert}
          <Button
            bind:ref={insertButton}
            size="sm"
            variant="secondary"
            disabled={text === undefined}
            onclick={() => {
              if (text !== undefined) onInsert(text);
            }}
          >Insert as text</Button>
        {/if}
      </div>
    </Popover.Content>
  </Popover.Root>

  <button
    type="button"
    onclick={onRemove}
    aria-label="Remove {label}"
    class="flex size-4 shrink-0 items-center justify-center rounded text-(--solus-text-tertiary) opacity-60 transition-[background-color,color,opacity,scale] duration-[var(--duration-quick)] hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary) hover:opacity-100 focus-visible:bg-(--solus-surface-hover) focus-visible:text-(--solus-text-primary) focus-visible:opacity-100 focus-visible:outline-none active:scale-[0.96] pointer-coarse:tap-area"
  >
    <XIcon size={11} />
  </button>
</div>
