<script lang="ts">
  import { X as CloseIcon } from '@lucide/svelte'
  import type { PlanComment } from '@solus/contracts/types'
  import { threadTime } from '../../lib/relative-time'
  import { CommentComposer } from '../ui/comment-composer'
  import CommentBody from './CommentBody.svelte'
  import UserAvatar from '../users/UserAvatar.svelte'
  import {
    authorLabel,
    canChangeThread,
    isAgentMessage,
    isResolved,
    messageUser,
    showsAuthor,
    visibleReplies,
  } from './lib/thread'
  import { getCommentViewer } from './lib/comment-viewer'

  interface Props {
    comment: PlanComment
    focused?: boolean
    anchorVisible?: boolean
    stickyEdge?: 'top' | 'bottom' | null
    moving?: boolean
    editing?: boolean
    now: number
    onFocus: () => void
    onResolve: (resolved: boolean) => void
    onReply: (text: string) => void
    onStartEdit: () => void
    onSaveEdit: (text: string) => void
    onCancelEdit: () => void
    onDelete: () => void
    onClose?: () => void
  }

  let {
    comment,
    focused = false,
    anchorVisible = true,
    stickyEdge = null,
    moving = false,
    editing = false,
    now,
    onFocus,
    onResolve,
    onReply,
    onStartEdit,
    onSaveEdit,
    onCancelEdit,
    onDelete,
    onClose,
  }: Props = $props()

  const byAgent = $derived(isAgentMessage(comment))
  const resolved = $derived(isResolved(comment))
  const replies = $derived(visibleReplies(comment))
  const viewer = getCommentViewer()
  const reader = $derived(viewer())
  const person = $derived(messageUser(comment, reader))
  const canChange = $derived(canChangeThread(comment, viewer()))

  let showResolved = $state(false)
  let allRepliesShown = $state(false)
  let replying = $state(false)

  const shownReplies = $derived(allRepliesShown ? (comment.replies ?? []) : replies.shown)

  const SETTLE_MS = 400
  let settling = $state(false)
  let settleTimer: ReturnType<typeof setTimeout> | null = null

  function handleResolve() {
    if (resolved) {
      onResolve(false)
      return
    }
    if (settling) return
    settling = true
    settleTimer = setTimeout(() => {
      settling = false
      settleTimer = null
      onResolve(true)
    }, SETTLE_MS)
  }

  $effect(() => () => {
    if (settleTimer) clearTimeout(settleTimer)
  })

  function activate(e: MouseEvent | KeyboardEvent) {
    if (e.target instanceof Element && e.target.closest('button, a, textarea')) return
    onFocus()
  }
</script>

{#if resolved && !showResolved}
  <div class="ctc-resolved-row" data-comment-id={comment.id}>
    <span class="ctc-resolved-row__dot" aria-hidden="true"></span>
    <span class="ctc-resolved-row__label">Resolved</span>
    <button type="button" class="ctc-text-btn" onclick={() => (showResolved = true)}>Show</button>
  </div>
{:else}
  <div
    class="ctc"
    class:ctc--focused={focused}
    class:ctc--solus={byAgent}
    class:ctc--resolved={resolved}
    class:ctc--stuck={!!stickyEdge}
    class:ctc--moving={moving}
    class:ctc--settling={settling}
    data-comment-id={comment.id}
    data-testid="comment-thread"
    role="button"
    tabindex="0"
    onclick={activate}
    onkeydown={(e) => {
      if (e.target instanceof Element && e.target.closest('button, a, textarea')) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        activate(e)
      }
    }}
  >
    {#if focused}<span class="ctc__edge" aria-hidden="true"></span>{/if}

    <div class="ctc__head">
      {#if byAgent}
        <span class="ctc__spark" aria-hidden="true">✦</span>
        <span class="ctc__author">{authorLabel(comment, reader)}</span>
      {:else if person}
        <UserAvatar user={person} size={16} />
        <span class="ctc__author" data-testid="comment-person">{person.displayName}</span>
      {/if}
      {#if comment.createdAt}
        <span class="ctc__time">{threadTime(comment.createdAt, now)}</span>
      {/if}

      <div class="ctc__verbs">
        {#if !editing && canChange}
          <button type="button" class="ctc-text-btn" onclick={onStartEdit}>Edit</button>
          <button type="button" class="ctc-text-btn" onclick={onDelete}>Delete</button>
        {/if}
        {#if reader.canReply}
          <button
            type="button"
            class="ctc-text-btn"
            data-testid="resolve-comment"
            onclick={handleResolve}>{resolved ? 'Reopen' : 'Resolve'}</button
          >
        {/if}
      </div>
      {#if onClose}
        <button type="button" class="ctc__close" aria-label="Close thread" onclick={onClose}>
          <CloseIcon size={14} />
        </button>
      {/if}
    </div>

    {#if !anchorVisible}
      <div class="ctc__anchor-row">
        <div class="ctc__anchor">“{comment.selectedText}”</div>
        {#if stickyEdge}
          <button type="button" class="ctc-text-btn ctc__back" onclick={onFocus}
            >{stickyEdge === 'top' ? '↑' : '↓'}</button
          >
        {/if}
      </div>
    {/if}

    <div class="ctc__convo">
      {#if editing}
        <div onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()} role="presentation">
          <CommentComposer
            initialValue={comment.comment}
            onSave={onSaveEdit}
            onCancel={onCancelEdit}
            placeholder="Edit comment…"
            submitOn="enter"
            surface="embedded"
          />
        </div>
      {:else}
        <CommentBody text={comment.comment} clamp />
      {/if}

      {#if replies.earlierCount > 0 && !allRepliesShown}
        <button type="button" class="ctc-text-btn ctc__earlier" onclick={() => (allRepliesShown = true)}
          >{replies.earlierCount} earlier {replies.earlierCount === 1 ? 'reply' : 'replies'}</button
        >
      {/if}

      {#each shownReplies as reply, i (reply.id)}
        {@const replyPerson = messageUser(reply, reader)}
        <div class="ctc__reply">
          {#if isAgentMessage(reply)}
            <span class="ctc__spark ctc__spark--reply" aria-hidden="true">✦</span>
          {:else if replyPerson}
            <UserAvatar user={replyPerson} size={16} class="mt-px" />
          {/if}
          <div class="ctc__reply-text">
            {#if showsAuthor(shownReplies, i)}
              {#if isAgentMessage(reply) || replyPerson}
                <span class="ctc__reply-author">{authorLabel(reply, reader)}</span>
              {/if}
              <span class="ctc__time">{threadTime(reply.createdAt, now)}</span>
            {/if}
            <CommentBody text={reply.text} />
          </div>
        </div>
      {/each}
    </div>

    {#if reader.canReply}
    <div class="ctc__footer">
      {#if replying}
        <div class="w-full" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()} role="presentation">
          <CommentComposer
            initialValue=""
            placeholder="Reply…"
            submitLabel="Reply"
            submitOn="enter"
            surface="embedded"
            onSave={(text) => {
              onReply(text)
              replying = false
            }}
            onCancel={() => (replying = false)}
          />
        </div>
      {:else}
        <button type="button" class="ctc__reply-open" onclick={() => (replying = true)}>Reply…</button>
        <span class="ctc__hint">↵</span>
      {/if}
    </div>
    {/if}
  </div>
{/if}

<style>
  .ctc {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.6875rem 0.75rem;
    border: 0.0625rem solid color-mix(in oklab, var(--solus-accent) 22%, var(--solus-container-border));
    border-radius: 1rem;
    background: var(--solus-popover-bg);
    text-align: left;
    cursor: pointer;
    outline: none;
    transition:
      background var(--duration-quick) var(--ease-premium),
      border-color var(--duration-quick) var(--ease-premium),
      box-shadow var(--duration-quick) var(--ease-premium);
  }
  .ctc--focused {
    border-color: color-mix(in oklab, var(--solus-accent) 45%, var(--solus-container-border));
    box-shadow: 0 0.5rem 1.375rem -0.875rem rgba(0, 0, 0, 0.45);
  }
  .ctc__edge {
    position: absolute;
    left: -0.5625rem;
    top: 0.5625rem;
    bottom: 0.5625rem;
    width: 0.125rem;
    border-radius: 9999px;
    background: var(--solus-art-2);
  }
  .ctc--solus {
    border-color: color-mix(in srgb, var(--solus-accent) 30%, transparent);
  }
  .ctc--solus.ctc--focused {
    border-color: color-mix(in srgb, var(--solus-accent) 55%, transparent);
  }
  .ctc--solus .ctc__edge {
    background: var(--solus-accent);
  }
  .ctc--resolved {
    border-color: color-mix(in srgb, var(--solus-art-3) 40%, transparent);
  }
  .ctc--settling {
    border-color: color-mix(in srgb, var(--solus-art-3) 55%, transparent);
    transition: border-color 400ms var(--ease-premium);
  }
  .ctc--stuck {
    box-shadow: 0 0.625rem 1.75rem -1rem rgba(0, 0, 0, 0.55);
  }
  .ctc--moving {
    box-shadow: none;
  }
  .ctc--moving .ctc__verbs,
  .ctc--moving .ctc__hint {
    opacity: 0;
  }
  .ctc:focus-visible {
    box-shadow: 0 0 0 0.125rem var(--solus-input-focus-ring);
  }

  .ctc__head {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
  }
  .ctc__spark {
    flex-shrink: 0;
    font-size: var(--text-xs);
    line-height: 1.1875rem;
    color: var(--solus-accent);
  }
  .ctc__spark--reply {
    width: 1.0625rem;
    text-align: center;
    font-size: var(--text-xs);
    line-height: 1.0625rem;
  }
  .ctc__author {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--solus-text-primary);
  }
  .ctc--solus .ctc__author {
    color: var(--solus-accent);
  }
  .ctc__time {
    font-size: var(--text-xs);
    color: var(--solus-text-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .ctc__verbs {
    margin-left: auto;
    display: flex;
    gap: 0.5rem;
    opacity: 0;
    transition: opacity var(--duration-quick) var(--ease-premium);
  }
  .ctc:hover .ctc__verbs,
  .ctc--focused .ctc__verbs,
  .ctc:focus-visible .ctc__verbs,
  .ctc__verbs:focus-within {
    opacity: 1;
  }
  .ctc-text-btn {
    padding: 0;
    border: none;
    background: transparent;
    font-family: inherit;
    font-size: var(--text-xs);
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition: color var(--duration-quick) var(--ease-premium);
  }
  .ctc-text-btn:hover {
    color: var(--solus-text-primary);
  }
  .ctc-text-btn:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.125rem;
    border-radius: 0.25rem;
  }
  .ctc__close {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    margin: -0.125rem -0.25rem -0.125rem 0;
    padding: 0;
    border: none;
    border-radius: 0.25rem;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
  }
  .ctc__close:hover {
    background: var(--solus-surface-hover);
    color: var(--solus-text-primary);
  }
  .ctc__close:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border);
    outline-offset: 0.125rem;
  }
  @media (pointer: coarse) {
    .ctc__close {
      width: 2.5rem;
      height: 2.5rem;
      margin: -0.75rem -0.625rem -0.75rem 0;
    }
  }
  .ctc__anchor-row {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    min-width: 0;
  }
  .ctc__anchor-row .ctc__anchor {
    flex: 1;
  }
  .ctc__back {
    flex-shrink: 0;
    font-size: var(--text-xs);
    line-height: 1;
  }
  .ctc__anchor {
    font-size: var(--text-xs);
    line-height: 1.5;
    color: var(--solus-text-tertiary);
    border-left: 0.125rem solid color-mix(in srgb, var(--solus-art-2) 55%, transparent);
    padding-left: 0.4375rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctc__convo {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .ctc--focused .ctc__convo {
    max-height: min(calc(var(--doc-viewport-h, 100vh) * 0.4), 26.25rem);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .ctc__earlier {
    align-self: flex-start;
  }
  .ctc__reply {
    display: flex;
    gap: 0.4375rem;
  }
  .ctc__reply-text {
    flex: 1;
    min-width: 0;
    font-size: var(--text-xs);
    line-height: 1.55;
  }
  .ctc__reply-author {
    font-weight: 500;
    color: var(--solus-text-primary);
    margin-right: 0.25rem;
  }
  .ctc__footer {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    padding-top: 0.4375rem;
    border-top: 0.0625rem solid color-mix(in srgb, var(--solus-art-border) 55%, transparent);
  }
  .ctc {
    --plain-editor-padding: 0.25rem 0;
  }
  .ctc :global(.cm-editor) {
    --plain-editor-font-size: var(--text-xs);
    --plain-editor-line-height: 1.6;
  }
  .ctc__reply-open {
    padding: 0;
    border: none;
    background: transparent;
    font-family: inherit;
    font-size: var(--text-xs);
    color: var(--solus-text-tertiary);
    cursor: pointer;
  }
  .ctc__reply-open:hover {
    color: var(--solus-text-primary);
  }
  .ctc__hint {
    margin-left: auto;
    font-family: 'Geist Mono', var(--solus-code-font-family);
    font-size: var(--text-xs);
    color: color-mix(in srgb, var(--solus-text-tertiary) 70%, transparent);
    opacity: 0;
    transition: opacity var(--duration-quick) var(--ease-premium);
  }
  .ctc:hover .ctc__hint {
    opacity: 1;
  }

  .ctc-resolved-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.125rem;
    font-size: var(--text-xs);
    color: var(--solus-text-tertiary);
  }
  .ctc-resolved-row__dot {
    width: 0.375rem;
    height: 0.375rem;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--solus-art-3) 70%, transparent);
  }
  .ctc-resolved-row__label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctc-resolved-row .ctc-text-btn {
    margin-left: auto;
  }

  @media (max-width: 767px) {
    .ctc__verbs {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ctc,
    .ctc__verbs,
    .ctc__hint,
    .ctc-text-btn {
      transition: none !important;
    }
  }
</style>
