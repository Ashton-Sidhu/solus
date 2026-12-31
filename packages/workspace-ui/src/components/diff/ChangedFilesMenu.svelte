<script lang="ts">
  import { Check, Search as SearchIcon } from "@lucide/svelte";
  import {
    changeFilterOptions,
    filterChangedFiles,
    isChangeKindSelected,
    toggleChangeKind,
    type ChangeKind,
  } from "@solus/client-core/change-breakdown";
  import { runtime } from "../../contexts";
  import { matchesSearch } from "../../lib/search-match";
  import { Input } from "../ui/input";
  import VirtualList from "../ui/list-page/VirtualList.svelte";
  import { menuRowVariants } from "../ui/menu/menu-row";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import { changedFileCountText, type ChangedFileSummary } from "./lib/review-header";

  interface Props {
    files: ChangedFileSummary[];
    scopeLabel: string;
    baseLabel: string;
    selectedKinds: ChangeKind[] | null;
    onSelectKinds?: (kinds: ChangeKind[] | null) => void;
    onOpenFile: (path: string) => void;
    onClose: () => void;
  }

  let { files, scopeLabel, baseLabel, selectedKinds, onSelectKinds, onOpenFile, onClose }: Props = $props();

  const MAX_LIST_HEIGHT = 352;
  const listId = $props.id();

  let query = $state("");
  let searchEl = $state<HTMLInputElement | null>(null);
  let listHeight = $state(0);
  let activePath = $state<string | null>(null);
  let keyboardPath = $state<string | null>(null);

  const rowHeight = $derived(runtime.isTouchDevice ? 44 : 32);
  const kindOptions = $derived(changeFilterOptions(files).filter((option) => option.fileCount > 0));
  const showsKinds = $derived(kindOptions.length > 1 || (!!onSelectKinds && selectedKinds !== null));
  const kindFiles = $derived(onSelectKinds ? filterChangedFiles(files, selectedKinds, (file) => file.path) : files);
  const shownFiles = $derived(query.trim() ? kindFiles.filter((file) => matchesSearch(file.displayPath, query)) : kindFiles);
  const activeIndex = $derived(Math.max(0, shownFiles.findIndex((file) => file.path === activePath)));
  const activeFile = $derived(shownFiles[activeIndex]);

  export function focusSearch() {
    if (!runtime.shouldSuppressFocus) searchEl?.focus();
  }

  function search(text: string) {
    query = text;
    moveTo(0);
  }

  function moveTo(index: number) {
    activePath = shownFiles[index]?.path ?? null;
    keyboardPath = activePath;
  }

  function pointTo(path: string) {
    activePath = path;
    keyboardPath = null;
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    if (event.isComposing || shownFiles.length === 0) return;
    const last = shownFiles.length - 1;
    const page = Math.max(1, Math.floor(listHeight / rowHeight) - 1);
    if (event.key === "ArrowDown") moveTo(activeIndex === last ? 0 : activeIndex + 1);
    else if (event.key === "ArrowUp") moveTo(activeIndex === 0 ? last : activeIndex - 1);
    else if (event.key === "PageDown") moveTo(Math.min(last, activeIndex + page));
    else if (event.key === "PageUp") moveTo(Math.max(0, activeIndex - page));
    else if (event.key === "Enter" && activeFile) onOpenFile(activeFile.path);
    else return;
    event.preventDefault();
  }

  // The review panel closes on Escape too, so the first press must stop here.
  function handleMenuKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }
</script>

{#snippet lineCounts(additions: number, deletions: number)}
  <span class="shrink-0 tabular-nums text-(--solus-diff-added-text-vivid)">+{additions}</span>
  <span class="shrink-0 tabular-nums text-(--solus-diff-removed-text-vivid)">−{deletions}</span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex min-h-0 flex-col" onkeydown={handleMenuKeydown}>
  <div class="flex shrink-0 items-baseline justify-between gap-3 px-4 pt-3 pb-1">
    <span class="menu-heading min-w-0 truncate p-0">Changed files · {scopeLabel}</span>
    <span class="shrink-0 text-xs tabular-nums text-(--solus-text-tertiary)" role="status">
      {changedFileCountText(shownFiles.length, files.length)}
    </span>
  </div>

  {#if files.length === 0}
    <p class="px-4 py-3 text-(--solus-text-tertiary)">No changes in this {scopeLabel}</p>
  {:else}
    <div class="flex h-9 shrink-0 items-center gap-2.5 px-4 text-(--solus-text-tertiary)">
      <SearchIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <Input
        bind:ref={searchEl}
        bind:value={() => query, search}
        bare
        class="text-(--solus-text-primary)"
        type="text"
        placeholder="Find a file by path"
        aria-label="Find a changed file"
        role="combobox"
        aria-expanded="true"
        aria-controls="{listId}-list"
        aria-activedescendant={activeFile ? `${listId}-${activeIndex}` : undefined}
        autocomplete="off"
        spellcheck={false}
        onkeydown={handleSearchKeydown}
      />
    </div>

    {#if showsKinds}
      <div role="group" aria-label="File categories" class="shrink-0 border-t border-(--solus-menu-hairline) p-1.5">
        {#each kindOptions as option (option.kind)}
          {@const isSelected = isChangeKindSelected(selectedKinds, option.kind)}
          {#snippet summary()}
            <span class="min-w-0 flex-1 truncate text-(--solus-text-primary)">
              {option.label}
              <span class="ml-1 tabular-nums text-(--solus-text-tertiary)">{option.fileCount}</span>
            </span>
            {@render lineCounts(option.additions, option.deletions)}
          {/snippet}
          {#if onSelectKinds}
            <button
              type="button"
              role="checkbox"
              aria-checked={isSelected}
              class="{menuRowVariants({ stagger: false })} w-full overflow-hidden text-left focus-visible:shadow-[shadow:inset_0_0_0_62rem_var(--solus-menu-hover-ink)]"
              onmousedown={(event) => event.preventDefault()}
              onclick={() => onSelectKinds(toggleChangeKind(selectedKinds, option.kind))}
            >
              <span
                aria-hidden="true"
                class="flex size-4 shrink-0 items-center justify-center rounded-sm border border-(--solus-text-tertiary)"
              >
                {#if isSelected}<Check class="size-3 text-(--solus-accent)" />{/if}
              </span>
              {@render summary()}
            </button>
          {:else}
            <div class={menuRowVariants({ stagger: false })}>{@render summary()}</div>
          {/if}
        {/each}
      </div>
    {/if}

    <div class="flex min-h-0 flex-col border-t border-(--solus-menu-hairline) p-1.5">
      {#if shownFiles.length === 0}
        <p class="px-2.5 py-1.5 text-(--solus-text-tertiary)">
          {query.trim() ? "No matching files" : "No files in the selected categories"}
        </p>
      {:else}
        <div
          id="{listId}-list"
          role="listbox"
          tabindex="-1"
          aria-label="Changed files"
          class="overflow-hidden"
          style:height="{Math.min(MAX_LIST_HEIGHT, shownFiles.length * rowHeight)}px"
          style:min-height="{Math.min(3, shownFiles.length) * rowHeight}px"
          bind:clientHeight={listHeight}
        >
          <VirtualList
            items={shownFiles}
            height={listHeight}
            itemSize={() => rowHeight}
            keyOf={(file) => file.path}
            activeKey={keyboardPath}
            showScrollbar
          >
            {#snippet children(file, index, style)}
              <button
                type="button"
                id="{listId}-{index}"
                role="option"
                tabindex="-1"
                aria-selected={index === activeIndex}
                aria-setsize={shownFiles.length}
                aria-posinset={index + 1}
                data-selected={index === activeIndex ? "" : undefined}
                {style}
                class="{menuRowVariants({ stagger: false })} min-h-0 cursor-pointer overflow-hidden text-left pointer-coarse:min-h-0"
                title={file.displayPath}
                onmousedown={(event) => event.preventDefault()}
                onpointermove={() => { if (index !== activeIndex) pointTo(file.path); }}
                onclick={() => onOpenFile(file.path)}
              >
                <span class="max-w-[70%] shrink-0 truncate text-(--solus-text-primary)">{file.name}</span>
                <span class="flex min-w-0 flex-1 text-(--solus-text-tertiary)">
                  <MiddleTruncate value={file.dir} showTitle={false} />
                </span>
                {@render lineCounts(file.additions, file.deletions)}
              </button>
            {/snippet}
          </VirtualList>
        </div>
      {/if}
    </div>
  {/if}

  <div class="flex shrink-0 items-center gap-1.5 border-t border-(--solus-menu-hairline) px-4 py-2 text-(--solus-text-tertiary)">
    <span class="shrink-0">Compared against</span>
    <MiddleTruncate value={baseLabel} class="text-(--solus-text-secondary)" />
  </div>
</div>
