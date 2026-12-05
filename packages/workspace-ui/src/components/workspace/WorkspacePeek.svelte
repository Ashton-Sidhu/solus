<script lang="ts">
  import { projectDirLabel } from "../../lib/paths";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { untrack } from "svelte";
  import { Pin as PushPinIcon, Trash2 as TrashIcon } from "@lucide/svelte";
  import type { WorkspaceItem } from "./lib/workspace-items";
  import { formatPeekAge, rowStatus } from "./lib/workspace-items";
  import { highlightRuns } from "../../lib/searchHighlight";
  import { peekBody, peekBox, peekOutline } from "./lib/workspace-peek";
  import { getSurfaceContext } from "../../contexts";
  import { portal } from "../portal";
  import { BottomSheet } from "../ui/bottom-sheet";

  interface Props {
    item: WorkspaceItem;
    anchor?: HTMLElement | null;
    ledger?: HTMLElement | null;
    query: string;
    pinned: boolean;
    variant?: "card" | "sheet";
    onOpen?: () => void;
    onTogglePin?: () => void;
    onDelete?: () => void;
    onClose?: () => void;
  }

  let {
    item,
    anchor = null,
    ledger = null,
    query,
    pinned,
    variant = "card",
    onOpen,
    onTogglePin,
    onDelete,
    onClose,
  }: Props = $props();

  const session = getSurfaceContext();

  const KIND_LABELS = { doc: "Doc", artifact: "Artifact" } as const;

  let loadedContent = $state<{ id: string; content: string } | null>(null);

  $effect(() => {
    const current = item;
    if (untrack(() => loadedContent?.id) === current.id) return;
    void loadContent(current);
  });

  async function loadContent(target: WorkspaceItem) {
    const work = await session.worksStore.ensureContent(
      target.id,
      "workspace-peek",
    );
    if (work) loadedContent = { id: target.id, content: work.content };
  }

  const content = $derived(
    loadedContent?.id === item.id ? loadedContent.content : null,
  );
  const contentReady = $derived(loadedContent?.id === item.id);
  const body = $derived(peekBody(item, content, query));
  const bodyRuns = $derived(highlightRuns(body, query));
  const outline = $derived(peekOutline(item, content));
  const statusLabel = $derived(rowStatus(item)?.label ?? "");

  let height = $state(0);
  const box = $derived.by(() => {
    const h = height;
    void item.id;
    if (!anchor || !ledger) return { left: 0, top: 0, width: 0 };
    return peekBox(
      anchor.getBoundingClientRect(),
      ledger.getBoundingClientRect(),
      h,
    );
  });
  const placed = $derived(height > 0);
</script>

{#snippet peekBodyBlock()}
  <div class="flex items-center gap-2 text-muted-foreground">
    <span class="text-xs font-normal uppercase">
      {KIND_LABELS[item.type]}
    </span>
    <span class="opacity-35" aria-hidden="true">·</span>
    <span class="truncate opacity-85" title={item.cwd}>
      {projectDirLabel(item.cwd)}
    </span>
    <span class="opacity-35" aria-hidden="true">·</span>
    <span class="shrink-0">{formatPeekAge(item.timestamp)}</span>
    {#if statusLabel}
      <span class="opacity-35" aria-hidden="true">·</span>
      <span class="shrink-0">{statusLabel}</span>
    {/if}
  </div>

  {#if body}
    <div class="peek-body leading-[1.6] text-muted-foreground text-pretty">
      {#each bodyRuns as run, i (i)}{#if run.hit}<mark
            class="rounded-[0.1875rem] bg-[color-mix(in_oklch,var(--foreground)_12%,transparent)] px-px text-inherit"
            >{run.text}</mark
          >{:else}{run.text}{/if}{/each}
    </div>
  {/if}

  <div class="h-px bg-[var(--hairline)]" aria-hidden="true"></div>

  <div class="flex gap-[22px]">
    <div class="flex flex-1 flex-col gap-[5px]">
      {#each outline.lines as line (line.n)}
        <span class="flex items-baseline gap-2 leading-[1.4]">
          <span
            class="tabular-nums text-muted-foreground opacity-70"
            >{line.n}</span
          >
          <span
            class="truncate text-[color-mix(in_oklch,var(--foreground)_74%,transparent)]"
            >{line.text}</span
          >
        </span>
      {/each}
      {#if outline.more > 0}
        <span class="pl-[26px] leading-[1.4] text-muted-foreground">
          +{outline.more} more
        </span>
      {/if}
    </div>
    {#if variant === "card"}
      <span
        class="shrink-0 self-end text-muted-foreground opacity-75"
      >
        ⏎ open · ⇧ hold to pin open
      </span>
    {/if}
  </div>
{/snippet}

{#if variant === "sheet"}
  <BottomSheet label={item.title} onClose={() => onClose?.()}>
    {#snippet header()}
      <div class="text-workspace-chrome font-medium text-pretty text-foreground">
        {item.title}
      </div>
    {/snippet}
    <div class="text-xs flex flex-col gap-2" data-testid="workspace-peek">
      {@render peekBodyBlock()}
    </div>
    {#snippet footer()}
      <div class="flex gap-[9px]">
        <button
          type="button"
          class="h-[50px] flex-1 rounded-lg border-0 bg-primary font-semibold text-primary-foreground [-webkit-tap-highlight-color:transparent] disabled:cursor-wait disabled:opacity-60 {contentReady
            ? 'cursor-pointer'
            : 'cursor-wait'}"
          onclick={contentReady ? onOpen : undefined}
          disabled={!contentReady}
        >
          {contentReady
            ? `Open ${KIND_LABELS[item.type].toLowerCase()}`
            : `Loading ${KIND_LABELS[item.type].toLowerCase()}…`}
        </button>
        {#if onTogglePin}
          <button
            type="button"
            class="flex size-[50px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-[var(--wash-2)] [-webkit-tap-highlight-color:transparent] {item.pinned
 ? 'text-[color-mix(in_oklch,var(--primary)_78%,var(--foreground))]'
 : 'text-foreground'}"
            onclick={onTogglePin}
            aria-pressed={item.pinned}
            aria-label={item.pinned ? "Unpin" : "Pin"}
          >
            <PushPinIcon size={18} />
          </button>
        {/if}
        {#if onDelete}
          <button
            type="button"
            class="flex size-[50px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-[var(--wash-2)] text-muted-foreground [-webkit-tap-highlight-color:transparent]"
            onclick={onDelete}
            aria-label="Delete document"
          >
            <TrashIcon size={18} />
          </button>
        {/if}
      </div>
    {/snippet}
  </BottomSheet>
{:else}
  <div
    use:portal={document.body}
    bind:clientHeight={height}
    class="text-xs fixed z-50 flex flex-col gap-2 rounded-2xl border border-[var(--solus-popover-border)] bg-[var(--solus-popover-bg)] p-[12px_14px_11px] text-left shadow-[shadow:var(--solus-popover-shadow)] backdrop-blur-[14px] {placed
 ? 'peek-in'
 : 'invisible'} {pinned ? '' : 'pointer-events-none'}"
    style="left:{box.left}px; top:{box.top}px; width:{box.width}px"
    role="tooltip"
    data-testid="workspace-peek"
  >
    {@render peekBodyBlock()}
  </div>
{/if}

<style>
  .peek-body {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .peek-in {
    animation: peek-pop 0.16s ease-out;
  }
  @keyframes peek-pop {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .peek-in {
      animation: peek-fade 0.16s ease-out;
    }
    @keyframes peek-fade {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }
  }
</style>
