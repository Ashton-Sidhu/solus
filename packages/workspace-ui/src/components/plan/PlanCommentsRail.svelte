<script lang="ts">
  import type { Snippet } from 'svelte'
  import { X as CloseIcon } from '@lucide/svelte'
  import type { PlanComment } from '@solus/contracts/types'
  import CommentThreadCard from '../comments/CommentThreadCard.svelte'
  import SettingsSelect from '../settings/SettingsSelect.svelte'
  import type { MeasuredAnchor } from '../comments/lib/anchors'
  import { layoutThreads, type ThreadAnchor } from '../comments/lib/rail-layout'
  import { openThreads, resolvedThreads } from '../comments/lib/thread'

  interface Props {
    comments: PlanComment[]
    pageComments?: PlanComment[]
    activeCommentId?: string | null
    editingCommentId?: string | null
    emptyHint?: string
    placement?: 'stacked' | 'anchored'
    anchors?: MeasuredAnchor[]
    settled?: boolean
    onScrollTo: (commentId: string) => void
    onHover: (commentId: string | null) => void
    onStartEdit: (commentId: string) => void
    onSaveEdit: (commentId: string, text: string) => void
    onCancelEdit: () => void
    onDelete: (commentId: string) => void
    onResolve?: (commentId: string, resolved: boolean) => void
    onReply?: (commentId: string, text: string) => void
    footer?: Snippet
    onClose?: () => void
  }

  let {
    comments,
    pageComments = [],
    activeCommentId = null,
    editingCommentId = null,
    emptyHint = 'Select text in the plan to add one.',
    placement = 'stacked',
    anchors = [],
    settled = true,
    onScrollTo,
    onHover,
    onStartEdit,
    onSaveEdit,
    onCancelEdit,
    onDelete,
    onResolve,
    onReply,
    footer,
    onClose,
  }: Props = $props()

  const anchorById = $derived(new Map(anchors.map((a) => [a.id, a])))

  let view = $state<'inline' | 'page'>('inline')
  const activeView = $derived(
    view === 'page'
      ? pageComments.length > 0
        ? 'page'
        : 'inline'
      : comments.length > 0 || pageComments.length === 0
        ? 'inline'
        : 'page',
  )
  const threads = $derived(activeView === 'page' ? pageComments : comments)
  const anchored = $derived(placement === 'anchored' && activeView === 'inline')

  const open = $derived(openThreads(threads).length)
  const resolved = $derived(resolvedThreads(threads).length)

  let now = $state(Date.now())
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(timer)
  })

  let heights = $state<Record<string, number>>({})
  let canvasEl: HTMLDivElement | null = $state(null)
  let canvasHeight = $state(0)

  const canvasBox = $derived.by(() => {
    void anchors
    void canvasHeight
    const rect = canvasEl?.getBoundingClientRect()
    return { top: rect?.top ?? 0, left: rect?.left ?? 0 }
  })

  let connectorWidth = $state(0)

  const layout = $derived.by(() => {
    if (!anchored) return null
    const items = threads
      .map((t) => {
        const anchor = anchorById.get(t.id)
        if (!anchor) return null
        return {
          id: t.id,
          anchorTop: anchor.anchorTop - canvasBox.top,
          height: heights[t.id] ?? 92,
        }
      })
      .filter((item) => item !== null)
    return layoutThreads(items, {
      focusedId: activeCommentId,
      viewport: { top: 0, bottom: canvasHeight },
    })
  })

  function connectorPath(commentId: string): string {
    const anchor = anchorById.get(commentId)
    const top = layout?.tops.get(commentId)
    if (!anchor || top === undefined || connectorWidth === 0) return ''
    const from = anchor.anchorBottom - canvasBox.top
    const to = top + 15
    const startX = Math.min(Math.max(anchor.anchorRight - canvasBox.left, 0), connectorWidth - 8)
    const span = connectorWidth - startX
    return `M${startX} ${from}C${startX + span * 0.46} ${from} ${startX + span * 0.54} ${from} ${connectorWidth} ${to}`
  }

  const visibleConnectors = $derived(
    settled && layout ? threads.filter((t) => layout.connectors.has(t.id)) : [],
  )

  function threadProps(comment: PlanComment) {
    return {
      comment,
      focused: activeCommentId === comment.id,
      anchorVisible: placement === 'anchored' ? (anchorById.get(comment.id)?.visible ?? true) : true,
      stickyEdge: activeCommentId === comment.id ? (layout?.stickyEdge ?? null) : null,
      moving: placement === 'anchored' && !settled,
      editing: editingCommentId === comment.id,
      now,
      onFocus: () => onScrollTo(comment.id),
      onResolve: (next: boolean) => onResolve?.(comment.id, next),
      onReply: (text: string) => onReply?.(comment.id, text),
      onStartEdit: () => onStartEdit(comment.id),
      onSaveEdit: (text: string) => onSaveEdit(comment.id, text),
      onCancelEdit,
      onDelete: () => onDelete(comment.id),
    }
  }

  let bodyEl: HTMLDivElement | null = $state(null)
  $effect(() => {
    const id = activeCommentId
    if (placement === 'anchored' || !id || !bodyEl) return
    bodyEl
      .querySelector(`[data-comment-id="${id}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'auto' })
  })
</script>

{#snippet railCard(thread: PlanComment)}
  <CommentThreadCard {...threadProps(thread)} />
{/snippet}

<aside class="plan-comments-rail">
  <div
    class="plan-comments-rail__header no-drag"
    class:plan-comments-rail__header--anchored={placement === 'anchored'}
  >
    <span class="plan-comments-rail__count"
      >{open} open{resolved > 0 ? ` · ${resolved} resolved` : ''}</span
    >
    {#if pageComments.length > 0}
      <div class="ml-auto shrink-0">
        <SettingsSelect
          options={[
            { value: 'inline', label: `Inline (${comments.length})` },
            { value: 'page', label: `Page (${pageComments.length})` },
          ]}
          value={activeView}
          onSelect={(next) => (view = next)}
          ariaLabel="Which comments"
          compact
        />
      </div>
    {/if}
    {#if onClose}
      <button
        type="button"
        class="plan-comments-rail__close"
        class:plan-comments-rail__close--alone={pageComments.length === 0}
        onclick={onClose}
        title="Hide comments"
        aria-label="Hide comments"
      >
        <CloseIcon size={14} aria-hidden="true" />
      </button>
    {/if}
  </div>

  {#if threads.length === 0}
    <p class="plan-comments-rail__empty">{emptyHint}</p>
  {:else if anchored}
    <div
      class="plan-comments-rail__canvas no-drag"
      class:plan-comments-rail__canvas--settled={settled}
      bind:this={canvasEl}
      bind:clientHeight={canvasHeight}
    >
      {#if layout && layout.above > 0}
        <button
          type="button"
          class="plan-comments-rail__edge plan-comments-rail__edge--top"
          title="Scroll to the nearest thread above"
          onclick={() => layout?.nearestAboveId && onScrollTo(layout.nearestAboveId)}
          onmouseenter={() => onHover(layout?.nearestAboveId ?? null)}
          onmouseleave={() => onHover(null)}
        >
          ↑ {layout.above}
        </button>
      {/if}

      <div
        class="plan-comments-rail__connectors"
        aria-hidden="true"
        bind:clientWidth={connectorWidth}
      >
        <svg>
          {#each visibleConnectors as thread (thread.id)}
            <path d={connectorPath(thread.id)} />
          {/each}
        </svg>
      </div>

      {#each threads as thread (thread.id)}
        <div
          class="plan-comments-rail__slot"
          class:plan-comments-rail__slot--stuck={!!layout?.stickyEdge &&
            activeCommentId === thread.id}
          style:transform="translateY({layout?.tops.get(thread.id) ?? 0}px)"
          style:visibility={layout?.tops.has(thread.id) && !layout.hidden.has(thread.id)
            ? 'visible'
            : 'hidden'}
          bind:clientHeight={heights[thread.id]}
          onmouseenter={() => onHover(thread.id)}
          onmouseleave={() => onHover(null)}
          role="presentation"
        >
          {@render railCard(thread)}
        </div>
      {/each}

      {#if layout && layout.below > 0}
        <button
          type="button"
          class="plan-comments-rail__edge plan-comments-rail__edge--bottom"
          title="Scroll to the nearest thread below"
          onclick={() => layout?.nearestBelowId && onScrollTo(layout.nearestBelowId)}
          onmouseenter={() => onHover(layout?.nearestBelowId ?? null)}
          onmouseleave={() => onHover(null)}
        >
          ↓ {layout.below}
        </button>
      {/if}
    </div>
  {:else}
    <div class="plan-comments-rail__body no-drag" bind:this={bodyEl}>
      {#each threads as thread (thread.id)}
        <div
          data-comment-id={thread.id}
          onmouseenter={() => onHover(thread.id)}
          onmouseleave={() => onHover(null)}
          role="presentation"
        >
          {@render railCard(thread)}
        </div>
      {/each}
    </div>
  {/if}

  {#if footer}
    <div class="plan-comments-rail__footer">
      {@render footer()}
    </div>
  {/if}
</aside>

<style>
  .plan-comments-rail {
    --rail-alley: 3.5rem;
    --rail-gutter: 1.5625rem;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    padding: 0.625rem 0 0.5rem;
    background: transparent;
    overflow: visible;
  }
  .plan-comments-rail__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    padding: 0 0.125rem 0.625rem;
    font-family: 'Geist Mono', var(--solus-code-font-family);
    font-size: var(--text-xs);
    font-weight: 500;

    text-transform: uppercase;
    color: var(--solus-text-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .plan-comments-rail__header--anchored {
    padding-left: var(--rail-gutter);
  }
  .plan-comments-rail__count {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plan-comments-rail__close {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    margin: -0.25rem -0.25rem -0.25rem 0;
    padding: 0;
    border: none;
    border-radius: 0.375rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      color var(--duration-quick) var(--ease-premium);
  }
  .plan-comments-rail__close--alone {
    margin-left: auto;
  }
  .plan-comments-rail__close:hover {
    background: color-mix(in srgb, var(--solus-text-tertiary) 12%, transparent);
    color: var(--solus-text-primary);
  }
  .plan-comments-rail__close:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.125rem;
  }
  @media (pointer: coarse) {
    .plan-comments-rail__close {
      width: 2.5rem;
      height: 2.5rem;
      margin: -0.75rem -0.5rem -0.75rem 0;
    }
  }
  .plan-comments-rail__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 0.125rem 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .plan-comments-rail__canvas {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    margin-left: calc(-1 * var(--rail-alley));
    padding-left: calc(var(--rail-alley) + var(--rail-gutter));
    pointer-events: none;
  }
  .plan-comments-rail__slot {
    position: absolute;
    top: 0;
    left: calc(var(--rail-alley) + var(--rail-gutter));
    right: 0;
    will-change: transform;
    pointer-events: auto;
  }
  .plan-comments-rail__canvas--settled .plan-comments-rail__slot {
    transition: transform 120ms var(--ease-premium);
  }
  .plan-comments-rail__slot--stuck {
    z-index: 2;
  }
  .plan-comments-rail__connectors {
    position: absolute;
    top: 0;
    left: 0;
    width: calc(var(--rail-alley) + var(--rail-gutter));
    height: 100%;
    pointer-events: none;
  }
  .plan-comments-rail__connectors svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .plan-comments-rail__connectors path {
    fill: none;
    stroke: color-mix(in srgb, var(--solus-art-2) 60%, transparent);
    stroke-width: 1.2;
  }
  .plan-comments-rail__edge {
    position: absolute;
    right: 0;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    height: 1.25rem;
    padding: 0 0.5rem;
    border: 0.0625rem solid color-mix(in srgb, var(--solus-art-2) 45%, transparent);
    border-radius: 9999px;
    background: color-mix(in srgb, var(--solus-art-2) 12%, var(--solus-container-bg));
    font-size: var(--text-xs);
    color: color-mix(in srgb, var(--solus-text-primary) 84%, var(--solus-text-tertiary));
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    pointer-events: auto;
    transition:
      background var(--duration-quick) var(--ease-premium),
      border-color var(--duration-quick) var(--ease-premium);
  }
  .plan-comments-rail__edge:hover {
    background: color-mix(in srgb, var(--solus-art-2) 20%, var(--solus-container-bg));
    border-color: color-mix(in srgb, var(--solus-art-2) 70%, transparent);
  }
  .plan-comments-rail__edge:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.125rem;
  }
  .plan-comments-rail__edge--top {
    top: 1rem;
  }
  .plan-comments-rail__edge--bottom {
    bottom: 1rem;
  }
  .plan-comments-rail__footer {
    flex-shrink: 0;
  }
  .plan-comments-rail__empty {
    margin: 0;
    padding: 0.25rem 0.125rem;
    font-size: var(--text-xs);
    line-height: 1.6;
    color: var(--solus-text-tertiary);
  }

  @media (prefers-reduced-motion: reduce) {
    .plan-comments-rail__canvas--settled .plan-comments-rail__slot,
    .plan-comments-rail__edge {
      transition: none !important;
    }
  }
</style>
