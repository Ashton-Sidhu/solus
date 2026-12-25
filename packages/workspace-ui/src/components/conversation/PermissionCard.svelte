<script lang="ts">
  import { on } from "svelte/events";
  import { getOwnerWindow } from "../../lib/owner-window";
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { Folder as FolderIcon, TriangleAlert as WarningIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from '../../contexts'
  import { AGENT_LABELS, requestExpiryText, type AgentId, type PermissionRequest } from '@solus/contracts/types'
  import { abbreviateHome } from '../../lib/paths'
  import CodeBlock from '../ui/CodeBlock.svelte'
  import { providerMark } from '../insights/lib/provider'
  import { fileChangePreviews } from './lib/fileChangePreview'
  import {
    formatWaiting,
    permissionCommand,
    permissionCwd,
    permissionFileLabel,
    permissionFooterOrder,
    permissionScope,
    othersTurnTitle,
    permissionKicker,
    destructiveStatement,
    splitPathTail,
  } from './lib/interrupt'
  import { presenceStore } from '../../contexts/presence/presence.store.svelte'
  import { canDriveSession } from '../../contexts/sharing/resource-roles'
  import { answersTurn, othersTurnLabel } from '../presence/lib/actor-name'
  import RemindTurnAuthor from './RemindTurnAuthor.svelte'
  import { formatReleaseTime } from './lib/queued-prompts'
  import InterruptCard from './InterruptCard.svelte'
  import { liveActivityClock } from '../../lib/shared-clock'
  import { conversationIsVisible } from './lib/conversation-visibility'
  import { z } from 'zod'
  import { runHost } from '../../contexts/workspace/run-location'

  const editStringDetailsSchema = z.object({
    old_string: z.string().optional(),
    new_string: z.string().optional(),
  })

  interface Props {
    tabId: string
    permission: PermissionRequest
    queueLength?: number
    respond?: (questionId: string, optionId: string) => void
    cwd?: string
    provider?: AgentId | null
    shortcuts?: boolean
  }

  let { tabId, permission, queueLength = 1, respond, cwd: runCwd, provider = null, shortcuts = true }: Props = $props()

  const session = getWorkspaceContext()
  const sess = $derived(session.sessionFor(tabId))
  const self = $derived(sess ? presenceStore.currentUserId(runHost(sess.run)) : null)
  const mayApprove = $derived(canDriveSession(runHost(sess?.run), sess?.id, "drive.approve"))
  const waitsOnAuthor = $derived(mayApprove && !answersTurn(permission.turnAuthor, self))
  const canDrive = $derived(mayApprove && !waitsOnAuthor)
  let responded = $state(false)
  const closed = $derived(responded || !!permission.expired)
  let askedAt = $state(Date.now())
  let now = $state(Date.now())
  let detailsOpen = $state(false)
  let hintedOptionId = $state<string | null>(null)

  $effect(() => {
    void permission.questionId
    responded = false
    detailsOpen = false
    hintedOptionId = null
    askedAt = Date.now()
  })

  const onScreen = conversationIsVisible()
  $effect(() => {
    if (closed || !onScreen()) return
    return liveActivityClock.subscribe((value) => { now = value })
  })

  const agentId = $derived(provider ?? sess?.run.provider ?? 'claude-code')
  const mark = $derived(providerMark(agentId))
  const agentName = $derived(AGENT_LABELS[agentId])
  const isEdit = $derived(permission.toolTitle === 'Edit')
  const isWrite = $derived(permission.toolTitle === 'Write')
  const input = $derived(permission.toolInput)
  const inputPath = $derived(input && 'file_path' in input && typeof input.file_path === 'string' ? input.file_path : 'file')
  const editChanges = $derived(fileChangePreviews(input))
  const hasEditStringDetails = $derived.by(() => {
    const parsed = editStringDetailsSchema.safeParse(input)
    return parsed.success && (parsed.data.old_string !== undefined || parsed.data.new_string !== undefined)
  })

  const command = $derived(permissionCommand(permission))
  const kicker = $derived(permissionKicker(permission))
  const destructive = $derived(command ? destructiveStatement(command.code) : null)
  const othersTurn = $derived(othersTurnLabel(permission.turnAuthor, self))
  const eyebrow = $derived(
    permission.subagent ? `Agent “${permission.subagent}” asks for permission`
      : othersTurn ? othersTurnTitle(kicker.title, othersTurn)
        : `${agentName} asks for permission`,
  )
  const cwd = $derived(runCwd || permissionCwd(permission, sess))
  const cwdParts = $derived(cwd ? splitPathTail(abbreviateHome(cwd)) : null)
  const waiting = $derived(formatWaiting(now - askedAt))
  const actions = $derived(permissionFooterOrder(permission.options))
  const hinted = $derived(permission.options.find((o) => o.optionId === hintedOptionId) ?? null)
  const hintedScope = $derived(hinted ? permissionScope(hinted.optionId, permission.toolTitle, agentName) : '')

  function handleOption(optionId: string) {
    if (closed) return
    responded = true
    if (respond) respond(permission.questionId, optionId)
    else void session.controls.respondPermission(tabId, permission.questionId, optionId).then((answered) => { if (!answered) responded = false })
  }

  function classFor(option: PermissionRequest['options'][number]): string {
    if (option === actions.affirmative) return 'interrupt-pill is-filled'
    if (option === actions.escape) return 'interrupt-pill is-text is-deny'
    return 'interrupt-pill'
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!shortcuts || !canDrive || tabId !== session.activeTabId || closed) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target
    if (target instanceof HTMLElement) {
      const tag = target.tagName
      if (tag === 'TEXTAREA' || tag === 'INPUT' || target.isContentEditable) return
    }

    if (e.key === 'Enter' && actions.affirmative) {
      e.preventDefault()
      handleOption(actions.affirmative.optionId)
    } else if (e.key === 'Escape' && actions.escape) {
      e.preventDefault()
      handleOption(actions.escape.optionId)
    }
  }

  const ownerWindow = getOwnerWindow();
  $effect(() => on(ownerWindow, "keydown", handleKeydown));
</script>

{#snippet loadingDiff()}
  <ContentSkeleton label="Loading preview" />
{/snippet}

<InterruptCard
  type="permission"
  title={eyebrow}
  {mark}
  tone={kicker.tone === 'destructive' ? 'destructive' : 'neutral'}
  testId="permission-card"
>
  {#snippet rail()}
    {#if queueLength > 1}<span>1 of {queueLength}</span>{/if}
    <button type="button" class="interrupt-link" aria-expanded={detailsOpen} onclick={() => (detailsOpen = !detailsOpen)}>Details</button>
    <span>{waiting}</span>
  {/snippet}

  <div class="flex flex-col gap-1">
    <p class="interrupt-title flex min-w-0 flex-wrap items-center gap-x-1.5">
      <span>{kicker.title}</span>
      {#if cwdParts}
        <span class="inline-flex min-w-0 items-center gap-1.5" title={cwdParts.head + cwdParts.tail}>
          <span class="text-(--muted-foreground)">in</span>
          <FolderIcon size={15} strokeWidth={1.75} class="shrink-0 text-(--solus-text-secondary)" />
          <span class="truncate">{cwdParts.tail}</span>
        </span>
      {/if}
    </p>
    {#if destructive}
      <p class="m-0 flex items-start gap-1.5 text-transcript-meta text-destructive">
        <WarningIcon size={13} strokeWidth={2.2} class="mt-[0.2em] shrink-0" />
        <span>Contains <code class="font-mono break-all">{destructive.statement}</code>, which {destructive.reason}.</span>
      </p>
    {/if}
  </div>

  {#if command}
    <div class="permission-command" data-slot="permission-command">
      <CodeBlock text={command.code} lang={command.language} />
    </div>
  {/if}

  {#if isEdit && editChanges.length > 0}
    {#each editChanges as change (change.path)}
      <div class="interrupt-payload">
        <div class="interrupt-payload-bar">
          <span class="interrupt-payload-label" title={change.path}>{permissionFileLabel(change.path, cwd)}</span>
          <div class="flex-1"></div>
          <span class="shrink-0 text-transcript-meta text-(--muted-foreground)">{change.kind}</span>
        </div>
        <div class="max-h-[11.25rem] overflow-auto">
          {#await import('../diff/Diff.svelte')}
            {@render loadingDiff()}
          {:then diffModule}
            {@const Diff = diffModule.default}
            <Diff patch={change.diff} />
          {/await}
        </div>
      </div>
    {/each}
  {:else if isEdit && input && hasEditStringDetails}
    {@const oldStr = typeof input.old_string === 'string' ? input.old_string : ''}
    {@const newStr = typeof input.new_string === 'string' ? input.new_string : ''}
    {@const filePath = inputPath}
    <div class="interrupt-payload">
      <div class="interrupt-payload-bar">
        <span class="interrupt-payload-label" title={filePath}>{permissionFileLabel(filePath, cwd)}</span>
      </div>
      <div class="max-h-[11.25rem] overflow-auto">
        {#await import('../diff/Diff.svelte')}
          {@render loadingDiff()}
        {:then diffModule}
          {@const Diff = diffModule.default}
          <Diff oldFile={{ name: filePath, contents: oldStr }} newFile={{ name: filePath, contents: newStr }} />
        {/await}
      </div>
    </div>
  {/if}

  {#if isWrite && input && 'content' in input && typeof input.content === 'string'}
    {@const filePath = inputPath}
    {@const contents = input.content}
    <div class="interrupt-payload">
      <div class="interrupt-payload-bar">
        <span class="interrupt-payload-label" title={filePath}>{permissionFileLabel(filePath, cwd)}</span>
      </div>
      <div class="max-h-[11.25rem] overflow-auto">
        {#await import('../diff/Diff.svelte')}
          {@render loadingDiff()}
        {:then diffModule}
          {@const Diff = diffModule.default}
          <Diff newFile={{ name: filePath, contents }} />
        {/await}
      </div>
    </div>
  {/if}

  {#if detailsOpen}
    <div class="interrupt-detail-table">
      <span class="text-(--muted-foreground)">request</span><span>{permission.questionId}</span>
      <span class="text-(--muted-foreground)">tool</span><span>{permission.toolTitle}</span>
      <span class="text-(--muted-foreground)">cwd</span><span>{cwd || '—'}</span>
      <span class="text-(--muted-foreground)">requested</span><span
        >{formatReleaseTime(askedAt / 1000)} · {waiting} ago</span
      >
    </div>
  {/if}

  {#snippet footer()}
    {#if permission.expired}
      <div class="flex justify-end"><span class="text-transcript-meta text-(--muted-foreground)" data-testid="permission-expired">{requestExpiryText(permission.expired)}</span></div>
    {:else if waitsOnAuthor && permission.turnAuthor}
      <RemindTurnAuthor author={permission.turnAuthor} remind={() => session.controls.remindTurnAuthor(tabId, permission.questionId)} />
    {:else if !canDrive}
      <div class="flex justify-end"><span class="text-transcript-meta text-(--muted-foreground)">Waiting for an editor</span></div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2" onmouseleave={() => (hintedOptionId = null)}>
        <p
          class="m-0 min-w-0 flex-1 text-transcript-meta text-(--muted-foreground) transition-opacity duration-150"
          class:opacity-0={!hintedScope}
          aria-live="polite"
        >{hintedScope}</p>
        <div class="flex flex-wrap items-center justify-end gap-1 max-[30rem]:w-full max-[30rem]:flex-col-reverse max-[30rem]:items-stretch">
          {#if actions.escape}
            <button
              type="button"
              class={classFor(actions.escape)}
              disabled={closed}
              data-testid="permission-option"
              data-kind="deny"
              onmouseenter={() => (hintedOptionId = actions.escape!.optionId)}
              onfocus={() => (hintedOptionId = actions.escape!.optionId)}
              onclick={() => handleOption(actions.escape!.optionId)}
            >
              {actions.escape.label}
              <span class="interrupt-key">esc</span>
            </button>
          {/if}
          {#each actions.middle as option (option.optionId)}
            <button
              type="button"
              class={classFor(option)}
              disabled={closed}
              data-testid="permission-option"
              data-kind="other"
              onmouseenter={() => (hintedOptionId = option.optionId)}
              onfocus={() => (hintedOptionId = option.optionId)}
              onclick={() => handleOption(option.optionId)}
            >
              {option.label}
            </button>
          {/each}
          {#if actions.affirmative}
            <button
              type="button"
              class={classFor(actions.affirmative)}
              disabled={closed}
              data-testid="permission-option"
              data-kind="allow"
              onmouseenter={() => (hintedOptionId = actions.affirmative!.optionId)}
              onfocus={() => (hintedOptionId = actions.affirmative!.optionId)}
              onclick={() => handleOption(actions.affirmative!.optionId)}
            >
              {actions.affirmative.label}
              <span class="interrupt-key">⏎</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  {/snippet}
</InterruptCard>

<style>
  .permission-command :global(.solus-code-block) {
    margin: 0;
  }
  .permission-command :global(.solus-code-head) {
    padding-bottom: 0;
    background: transparent;
  }
  .permission-command :global(.solus-code-lang) {
    letter-spacing: normal;
    text-transform: none;
  }
  .permission-command :global(pre) {
    max-height: 20rem;
    padding-top: 0.5rem;
    overflow-y: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .permission-command :global(.code-line) {
    display: inline-block;
    width: 100%;
    padding-left: 2ch;
    text-indent: -2ch;
    vertical-align: top;
  }
</style>
