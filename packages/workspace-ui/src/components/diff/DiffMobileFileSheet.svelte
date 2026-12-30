<script lang="ts">
  import { fly } from "svelte/transition";
  import { X as XIcon } from "@lucide/svelte";
  import type { FileDiffMetadata } from "@pierre/diffs";
  import {
    diffFilePath,
    diffFileStats,
    diffFileStatus,
  } from "../../lib/diffTreeAdapter";
  import { toTreeDisplayPath } from "../../lib/diffTreeAdapter";
  import { matchesSearch } from "../../lib/search-match";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { SearchField } from "../ui/search-field";
  import VirtualList from "../ui/list-page/VirtualList.svelte";
  import { changedFileCountText } from "./lib/review-header";

  interface Props {
    files: FileDiffMetadata[];
    onClose: () => void;
    onSelect: (path: string) => void;
  }

  let { files, onClose, onSelect }: Props = $props();

  const ROW_HEIGHT = 58;
  const LIST_PADDING = 12;

  let query = $state("");
  let listHeight = $state(0);
  const shownFiles = $derived(
    query.trim() ? files.filter((file) => matchesSearch(diffFilePath(file), query)) : files,
  );

  const totals = $derived(
    files.reduce(
      (sum, file) => {
        const stats = diffFileStats(file);
        return {
          additions: sum.additions + stats.additions,
          deletions: sum.deletions + stats.deletions,
        };
      },
      { additions: 0, deletions: 0 },
    ),
  );
  const totalChanged = $derived(totals.additions + totals.deletions);
  const addedShare = $derived(
    totalChanged === 0 ? 0 : Math.round((totals.additions / totalChanged) * 100),
  );

  function splitPath(path: string) {
    const display = toTreeDisplayPath(path);
    const cut = display.lastIndexOf("/");
    if (cut < 0) return { name: display, folder: "" };
    return { name: display.slice(cut + 1), folder: display.slice(0, cut) };
  }
</script>

<button
  type="button"
  class="mobile-tree-backdrop modal-backdrop"
  aria-label="Close changed files"
  onclick={onClose}
></button>
<div
  class="mobile-tree-sheet"
  transition:fly={{ y: 320, duration: 220, opacity: 1 }}
  role="dialog"
  aria-label="Changed files"
  data-testid="mobile-tree-sheet"
>
  <div class="mobile-tree-grabber" aria-hidden="true"></div>
  <div class="mobile-tree-header">
    <span class="mobile-tree-label">Changed files</span>
    <span class="flex-1"></span>
    <span class="mobile-tree-count tabular-nums"
      >{changedFileCountText(shownFiles.length, files.length)}</span
    >
    <button
      type="button"
      onclick={onClose}
      aria-label="Close file list"
      class="mobile-tree-close"
    >
      <XIcon size={16} />
    </button>
  </div>

  {#if totalChanged > 0}
    <div class="mobile-tree-summary">
      <span class="mobile-tree-bar" aria-hidden="true">
        <span class="mobile-tree-bar-add" style="width:{addedShare}%"></span>
        <span class="mobile-tree-bar-del" style="width:{100 - addedShare}%"></span>
      </span>
      <span class="mobile-tree-stats tabular-nums">
        <span style="color:var(--solus-diff-added-text-vivid)"
          >+{totals.additions}</span
        >
        <span style="color:var(--solus-diff-removed-text-vivid)"
          >−{totals.deletions}</span
        >
      </span>
    </div>
  {/if}

  <div class="flex shrink-0 px-3 pt-2.5 pb-1.5">
    <SearchField bind:value={query} placeholder="Find a file by path" class="min-h-11" />
  </div>

  {#if shownFiles.length === 0}
    <p class="px-4 py-3 text-(--solus-text-tertiary)">No matching files</p>
  {/if}
  <div
    class="min-h-0 shrink px-2"
    style:height="{shownFiles.length * ROW_HEIGHT + LIST_PADDING}px"
    bind:clientHeight={listHeight}
  >
    <VirtualList items={shownFiles} height={listHeight} itemSize={() => ROW_HEIGHT} keyOf={diffFilePath} showScrollbar>
    {#snippet children(file, _index, style)}
      {@const filePath = diffFilePath(file)}
      {@const status = diffFileStatus(file)}
      {@const stats = diffFileStats(file)}
      {@const parts = splitPath(filePath)}
      <button
        type="button"
        class="mobile-tree-row"
        {style}
        onclick={() => onSelect(filePath)}
      >
        <span class="mobile-tree-status" data-status={status}>{status}</span>
        <span class="mobile-tree-names">
          <span class="mobile-tree-name"><MiddleTruncate value={parts.name} /></span>
          {#if parts.folder}
            <span class="mobile-tree-folder">{parts.folder}</span>
          {/if}
        </span>
        <span class="mobile-tree-stats tabular-nums">
          {#if stats.additions > 0}<span
              style="color:var(--solus-diff-added-text-vivid)"
              >+{stats.additions}</span
            >{/if}
          {#if stats.deletions > 0}<span
              style="color:var(--solus-diff-removed-text-vivid)"
              >−{stats.deletions}</span
            >{/if}
        </span>
      </button>
    {/snippet}
    </VirtualList>
  </div>
</div>

<style>
  .mobile-tree-backdrop {
    position: absolute;
    inset: 0;
    z-index: 40;
    padding: 0;
    border: 0;
  }
  .mobile-tree-sheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 41;
    display: flex;
    flex-direction: column;
    max-height: 70%;
    padding-bottom: max(0.5rem, env(safe-area-inset-bottom, 0));
    border-top-left-radius: 1rem;
    border-top-right-radius: 1rem;
    background: var(--solus-container-bg);
    border-top: 0.0625rem solid var(--solus-container-border);
    box-shadow: 0 -0.5rem 1.5rem rgba(0, 0, 0, 0.18);
  }
  .mobile-tree-grabber {
    width: 2.25rem;
    height: 0.25rem;
    margin: 0.5rem auto 0.25rem;
    border-radius: 0.125rem;
    background: var(--solus-container-border);
    flex-shrink: 0;
  }
  .mobile-tree-header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.75rem 0.5rem;
    border-bottom: 0.0625rem solid var(--solus-container-border);
    flex-shrink: 0;
  }
  .mobile-tree-close {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    color: var(--solus-text-tertiary);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  .mobile-tree-close:active {
    background: var(--solus-surface-hover);
  }
  .mobile-tree-label {
    font-size: var(--text-xs);
    font-weight: 500;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted-foreground);
  }

  .mobile-tree-count {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    opacity: 0.75;
  }

  .mobile-tree-summary {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.625rem 0.875rem;
    border-bottom: 0.0625rem solid var(--hairline);
    flex-shrink: 0;
  }

  .mobile-tree-bar {
    display: flex;
    flex: 1;
    height: 0.375rem;
    border-radius: 624.9375rem;
    overflow: hidden;
    background: var(--wash-3);
  }

  .mobile-tree-bar-add {
    background: color-mix(in oklch, var(--success) 70%, transparent);
  }

  .mobile-tree-bar-del {
    background: color-mix(in oklch, var(--failure) 65%, transparent);
  }

  .mobile-tree-row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    padding: 0.5rem 0.625rem;
    border-radius: 0.75rem;
    background: transparent;
    border: none;
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .mobile-tree-names {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    flex: 1;
    min-width: 0;
  }

  .mobile-tree-name {
    font-family: var(--solus-code-font-family);
    font-size: var(--text-sm);
    color: var(--solus-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-tree-folder {
    font-family: var(--solus-code-font-family);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    opacity: 0.7;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
    text-align: left;
  }
  .mobile-tree-row:active {
    background: var(--solus-surface-hover);
  }
  .mobile-tree-status {
    flex-shrink: 0;
    width: 1.125rem;
    text-align: center;
    font-size: var(--text-xs);
    font-weight: 500;
    font-family: var(--solus-code-font-family);
    color: var(--solus-text-tertiary);
  }
  .mobile-tree-status[data-status="A"] {
    color: var(--solus-status-complete);
  }
  .mobile-tree-status[data-status="D"] {
    color: var(--solus-status-error);
  }
  .mobile-tree-status[data-status="M"],
  .mobile-tree-status[data-status="R"] {
    color: var(--solus-accent);
  }
  .mobile-tree-stats {
    flex-shrink: 0;
    display: flex;
    gap: 0.375rem;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
