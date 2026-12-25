import type { PromptOptions, QueuedPromptReason, SessionRunInput } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'
import { type QueuedModelSelection, type SessionQueueMutation } from '@solus/contracts/session-queue'
import type { RunLedger, SavedQueueEntry } from '../../data/sessions/run-ledger'
import type { SessionRunRequest } from '../session-runtime'
import { instructionsFor } from '../agents/run-input'
import { agentTextOf, turnTextOf } from './agent-text'

export interface QueuedRequest {
  queueId: string
  prompt: string
  sessionId: string
  deviceId?: string
  run: SessionRunRequest
  reason: QueuedPromptReason
  resolve(value: void): void
  reject(reason: Error): void
  enqueuedAt: number
  sourceSessionId?: string
  rateLimitSessionId?: string
  releaseAt?: number
  rateLimitType?: string
  revision?: number
  held?: boolean
  error?: string
  author?: User
  requestedInput?: SessionRunInput
  started?: boolean
  cancelTurn?: () => void
  attempt?: number
  hasEditedModel?: boolean
}

function assertEditable(options: PromptOptions, edit: Extract<SessionQueueMutation, { kind: 'edit' }>): void {
  if (options.suggestedBy) throw new Error('A suggestion cannot be edited in the queue. Remove it instead.')
  if (options.sender?.kind === 'service') throw new Error('The prompt of a service cannot be edited in the queue. Remove it instead.')
  if (options.sender?.kind !== 'agent' || !options.sender.forwarded) return
  if (edit.text !== options.displayPrompt || edit.attachmentContext !== undefined || edit.attachments || edit.images || edit.imageRefs) {
    throw new Error('A forwarded message cannot be rewritten. Remove it and send a new message instead.')
  }
}

function editedPromptOptions(
  previous: PromptOptions,
  edit: Extract<SessionQueueMutation, { kind: 'edit' }>,
  prompt: string,
  isSameText: boolean,
): PromptOptions {
  const options = { ...previous, prompt, displayPrompt: edit.text }
  if (edit.attachmentContext !== undefined) options.queueAttachmentContext = edit.attachmentContext
  if (edit.attachments !== undefined) {
    options.queueAttachments = edit.attachments
    delete options.fileAttachmentRefs
  }
  if (edit.composer !== undefined || !isSameText || edit.attachments !== undefined) {
    options.queueComposer = edit.composer ?? undefined
  }
  if (edit.images !== undefined) options.imageAttachments = edit.images
  if (edit.imageRefs !== undefined) options.imageAttachmentRefs = edit.imageRefs
  return options
}

export class SessionRequestQueue {
  private readonly queues = new Map<string, QueuedRequest[]>()
  private readonly claimed = new Map<string, QueuedRequest[]>()

  constructor(private readonly ledger?: RunLedger) {
    for (const entry of ledger?.loadQueue() ?? []) {
      if (entry.options.sender?.kind === 'service') continue
      const queue = this.queues.get(entry.sessionId) ?? []
      queue.push({
        ...entry, held: true,
        error: entry.started ? 'The host stopped after this entry started. Check its history before resuming.' : entry.error,
        run: {
          automationId: entry.automationId,
          input: entry.input, options: entry.options, tools: [], sessionId: entry.sessionId,
          target: { kind: 'session', sessionId: entry.sessionId }, runId: entry.runId, exchangeIds: entry.exchangeIds, reportExchangeIds: entry.reportExchangeIds,
        },
        resolve: () => {}, reject: () => {},
      })
      this.queues.set(entry.sessionId, queue)
    }
  }

  get size(): number { return new Set([...this.queues.keys(), ...this.claimed.keys()]).size }
  get(sessionId: string): QueuedRequest[] | undefined { return this.queues.get(sessionId) }
  isRunning(sessionId: string): boolean { return (this.claimed.get(sessionId)?.length ?? 0) > 0 }
  values(): IterableIterator<QueuedRequest[]> { return this.queues.values() }

  enqueue(entry: QueuedRequest, position: 'first' | 'last' = 'last'): void {
    const queue = this.queues.get(entry.sessionId) ?? []
    entry.revision ??= 0
    if (position === 'first') queue.unshift(entry)
    else queue.push(entry)
    this.queues.set(entry.sessionId, queue)
    try { this.save(entry.sessionId) } catch (error) {
      queue.splice(queue.indexOf(entry), 1)
      if (!queue.length) this.queues.delete(entry.sessionId)
      throw error
    }
  }

  hasPrompt(sessionId: string, clientPromptId: string): boolean {
    return this.hasPromptMatching(sessionId, (options) => options.clientPromptId === clientPromptId)
  }

  hasPromptMatching(sessionId: string, matches: (options: PromptOptions) => boolean): boolean {
    return this.queues.get(sessionId)?.some(({ run }) => matches(run.options)) === true
      || this.claimed.get(sessionId)?.some(({ run }) => matches(run.options)) === true
  }

  edit(entry: QueuedRequest, mutation: Extract<SessionQueueMutation, { kind: 'edit' }>, reports?: { reportExchangeIds?: string[]; exchangeIds?: string[] }, defaultModel?: string): void {
    const options = entry.run.options
    assertEditable(options, mutation)
    const text = turnTextOf(options)
    const isSameText = mutation.text === (options.displayPrompt ?? options.prompt) && mutation.attachmentContext === undefined
    if (!isSameText && !text) throw new Error('This queued prompt cannot be edited here. Remove it and send it again.')
    const prompt = isSameText || !text ? options.prompt : agentTextOf({ ...text, shown: mutation.text, ...(mutation.attachmentContext !== undefined && { files: mutation.attachmentContext }) })
    const previousInput = entry.run.input
    const previousRequestedInput = entry.requestedInput
    const hadEditedModel = entry.hasEditedModel
    const { selection } = mutation
    if (selection) {
      entry.run.input = entry.requestedInput = editedRunInput(previousRequestedInput ?? previousInput, selection, defaultModel)
      entry.hasEditedModel = true
    }
    const previousOptions = options
    const previousReportIds = entry.run.reportExchangeIds
    const previousExchangeIds = entry.run.exchangeIds
    const previousText = entry.prompt
    const previousRevision = entry.revision
    entry.run.options = editedPromptOptions(options, mutation, prompt, isSameText)
    entry.prompt = mutation.text
    entry.revision = (entry.revision ?? 0) + 1
    if (reports?.reportExchangeIds) entry.run.reportExchangeIds = reports.reportExchangeIds
    if (reports?.exchangeIds) entry.run.exchangeIds = reports.exchangeIds
    try { this.save(entry.sessionId) } catch (error) {
      entry.run.input = previousInput
      entry.requestedInput = previousRequestedInput
      entry.hasEditedModel = hadEditedModel
      entry.run.options = previousOptions
      entry.run.reportExchangeIds = previousReportIds
      entry.run.exchangeIds = previousExchangeIds
      entry.prompt = previousText
      entry.revision = previousRevision
      throw error
    }
  }

  rebind(sessionId: string, current: SessionRunInput): void {
    const previous = (this.queues.get(sessionId) ?? []).map((entry) => ({ entry, input: entry.run.input, revision: entry.revision }))
    for (const entry of this.queues.get(sessionId) ?? []) {
      const requested = entry.requestedInput ?? entry.run.input
      const input = entry.run.input
      if (input.provider !== requested.provider || input.model !== requested.model || input.reasoningEffort !== requested.reasoningEffort || input.fastMode !== requested.fastMode || input.contextWindow !== requested.contextWindow) {
        entry.revision = (entry.revision ?? 0) + 1
      }
      entry.run.input = { ...requested, agentSessionId: requested.provider === current.provider ? current.agentSessionId : requested.agentSessionId }
    }
    try { this.save(sessionId) } catch (error) {
      for (const saved of previous) {
        saved.entry.run.input = saved.input
        saved.entry.revision = saved.revision
      }
      throw error
    }
  }

  claim(sessionId: string): QueuedRequest | undefined {
    const entry = this.queues.get(sessionId)?.[0]
    if (!entry || entry.held) return undefined
    const claimed = this.claimed.get(sessionId) ?? []
    claimed.push(entry)
    this.claimed.set(sessionId, claimed)
    this.queues.get(sessionId)!.shift()
    try { this.save(sessionId) } catch (error) {
      claimed.pop()
      this.queues.get(sessionId)!.unshift(entry)
      if (!claimed.length) this.claimed.delete(sessionId)
      throw error
    }
    return entry
  }

  parkAutomation(sessionId: string, queueId: string, releaseAt?: number, rateLimitType?: string): QueuedRequest | undefined {
    const claimed = this.claimed.get(sessionId)
    const entry = claimed?.find(item => item.queueId === queueId && item.run.automationId)
    if (!claimed || !entry) return
    claimed.splice(claimed.indexOf(entry), 1)
    entry.attempt = (entry.attempt ?? 0) + 1
    entry.cancelTurn = undefined
    entry.reason = 'rate_limit'
    entry.rateLimitSessionId = sessionId
    entry.releaseAt = releaseAt
    entry.rateLimitType = rateLimitType
    try { this.enqueue(entry, 'first') } catch (error) {
      this.holdUncertain(entry, 'Could not save the rate limit retry. Check the session history before resuming. ' + String(error))
    }
    return entry
  }

  settle(entry: QueuedRequest, failure?: string): void {
    const error = entry.run.options.sender?.kind === 'service' ? undefined : failure
    const claimed = this.claimed.get(entry.sessionId)
    const index = claimed?.indexOf(entry) ?? -1
    const previous = { error: entry.error, held: entry.held, revision: entry.revision }
    if (index >= 0) claimed!.splice(index, 1)
    if (error) {
      entry.error = error
      entry.held = true
      entry.revision = (entry.revision ?? 0) + 1
      const queue = this.queues.get(entry.sessionId) ?? []
      queue.unshift(entry)
      this.queues.set(entry.sessionId, queue)
    }
    try { this.save(entry.sessionId) } catch (saveError) {
      if (error) {
        const queue = this.queues.get(entry.sessionId)
        const pendingIndex = queue?.indexOf(entry) ?? -1
        if (pendingIndex >= 0) queue!.splice(pendingIndex, 1)
        if (!queue?.length) this.queues.delete(entry.sessionId)
        entry.error = previous.error
        entry.held = previous.held
        entry.revision = previous.revision
      }
      if (index >= 0) claimed!.splice(index, 0, entry)
      throw saveError
    }
  }

  remove(sessionId: string, queueId: string): QueuedRequest | undefined {
    const queue = this.queues.get(sessionId)
    const index = queue?.findIndex((entry) => entry.queueId === queueId) ?? -1
    if (index < 0) return undefined
    const [entry] = queue!.splice(index, 1)
    try { this.save(sessionId) } catch (error) { queue!.splice(index, 0, entry!); throw error }
    return entry
  }

  holdUncertain(entry: QueuedRequest, error: string): void {
    const claimed = this.claimed.get(entry.sessionId)
    const index = claimed?.indexOf(entry) ?? -1
    if (index >= 0) claimed!.splice(index, 1)
    if (!claimed?.length) this.claimed.delete(entry.sessionId)
    const queue = this.queues.get(entry.sessionId) ?? []
    if (!queue.includes(entry)) queue.unshift(entry)
    this.queues.set(entry.sessionId, queue)
    entry.held = true
    entry.error = error
    entry.revision = (entry.revision ?? 0) + 1
  }

  move(sessionId: string, queueId: string, beforeQueueId: string | null): void {
    const queue = this.queues.get(sessionId) ?? []
    const index = queue.findIndex((entry) => entry.queueId === queueId)
    if (index < 0 || beforeQueueId === queueId) throw new Error('Queue entry changed. Refresh the queue.')
    const before = beforeQueueId === null ? queue.length : queue.findIndex((entry) => entry.queueId === beforeQueueId)
    if (before < 0) throw new Error('Queue destination changed. Refresh the queue.')
    const [entry] = queue.splice(index, 1)
    queue.splice(before > index ? before - 1 : before, 0, entry)
    const revisions = queue.map((item) => item.revision)
    for (const item of queue) item.revision = (item.revision ?? 0) + 1
    try { this.save(sessionId) } catch (error) {
      queue.forEach((item, position) => { item.revision = revisions[position] })
      queue.splice(queue.indexOf(entry), 1)
      queue.splice(index, 0, entry)
      throw error
    }
  }

  save(sessionId: string): void {
    const pending = this.queues.get(sessionId) ?? []
    const active = this.claimed.get(sessionId) ?? []
    const entries: SavedQueueEntry[] = [...active, ...pending].map((entry) => ({
      queueId: entry.queueId, sessionId, prompt: entry.prompt, enqueuedAt: entry.enqueuedAt,
      reason: entry.reason, revision: entry.revision ?? 0, held: !!entry.held,
      error: entry.error, input: entry.run.input, options: entry.run.options,
      requestedInput: entry.requestedInput, hasEditedModel: entry.hasEditedModel,
      author: entry.run.actor?.user ?? entry.author, sourceSessionId: entry.sourceSessionId,
      rateLimitSessionId: entry.rateLimitSessionId, releaseAt: entry.releaseAt, rateLimitType: entry.rateLimitType,
      automationId: entry.run.automationId,
      runId: entry.run.runId, exchangeIds: entry.run.exchangeIds, reportExchangeIds: entry.run.reportExchangeIds, started: entry.started || active.includes(entry),
    }))
    this.ledger?.saveQueue(sessionId, entries)
    if (!pending.length) this.queues.delete(sessionId)
    if (!active.length) this.claimed.delete(sessionId)
  }
}

function editedRunInput(source: SessionRunInput, selection: QueuedModelSelection, defaultModel?: string): SessionRunInput {
  const { provider, modelConfig } = selection
  const model = modelConfig.modelId ?? defaultModel ?? ''
  return {
    ...source,
    provider,
    agentSessionId: provider === source.provider ? source.agentSessionId : null,
    model,
    preferredModel: modelConfig.modelId,
    reasoningEffort: modelConfig.reasoningEffort,
    contextWindow: modelConfig.contextWindow,
    fastMode: modelConfig.fastMode,
    modelInstructions: model === source.model
      ? source.modelInstructions
      : instructionsFor(source.executionPreferences, model).modelInstructions,
  }
}
