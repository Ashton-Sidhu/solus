import { createHash } from 'node:crypto'
import type { Activity, ActivityKind } from '@solus/contracts/activity'
import { forwardingHeader, splitPromptFiles, stripAttachedFileLines } from '@solus/contracts/injected-context'
import { startsHistoryTurn, type SessionLoadMessage } from '@solus/contracts/session-history'
import type { PromptSender } from '@solus/contracts/types'
import type { Attribution, User } from '@solus/contracts/user'
import type { RecordScope } from '../../admission/principal'
import { activityFor, appendActivity, newActivity } from './activity'
import { amendCachedRowsDigest } from '../sessions/history-blocks'


export type RecordedPromptSender = PromptSender | Extract<Attribution, { kind: 'user' }>

const MATCH_WINDOW_MS = 10 * 60 * 1000

export function promptHash(text: string): string {
  return createHash('sha256').update(text.trim()).digest('base64url')
}

function rowHashes(content: string): string[] {
  const typed = stripAttachedFileLines(content)
  return typed === content ? [promptHash(content)] : [promptHash(content), promptHash(typed)]
}

export interface PromptTurnRecord {
  agentText: string
  turnId?: string
  shown?: string
  suggestedBy?: User
}

export async function recordPromptSender(organizationId: string, sessionId: string, sender: RecordedPromptSender, turn: PromptTurnRecord): Promise<void> {
  const kind: Extract<ActivityKind, { kind: 'prompt_sent' }> = { kind: 'prompt_sent', promptHash: promptHash(stripAttachedFileLines(turn.agentText)) }
  if (turn.suggestedBy && sender.kind === 'user') {
    kind.suggestedBy = turn.suggestedBy
    if (turn.shown !== undefined) kind.shown = turn.shown
  }
  const activity = newActivity({ kind: 'session', id: sessionId }, sender, kind)
  if (turn.turnId) activity.turnId = turn.turnId
  await appendActivity(organizationId, activity)
}

function withShownText(content: string, shown: string): string {
  const { text } = splitPromptFiles(content)
  return content.slice(0, content.length - text.length) + shown
}

function indexedPrompts(messages: SessionLoadMessage[]): Array<{ index: number; message: SessionLoadMessage }> {
  const prompts: Array<{ index: number; message: SessionLoadMessage }> = []
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    if (startsHistoryTurn(message)) prompts.push({ index, message })
  }
  return prompts
}

function serializeStampedPatch(messages: readonly SessionLoadMessage[], indices: ReadonlySet<number>): string {
  const entries = [...indices].sort((a, b) => a - b).map((index) => {
    const message = messages[index]!
    return [index, message.author ?? null, message.sender ?? null, message.suggestedBy ?? null, message.content]
  })
  return JSON.stringify(entries)
}

function applySender(message: SessionLoadMessage, by: RecordedPromptSender, record: Extract<ActivityKind, { kind: 'prompt_sent' }>): void {
  if (by.kind === 'user') {
    message.author = by.user
    if (record.suggestedBy) message.suggestedBy = record.suggestedBy
    if (record.shown !== undefined) message.content = withShownText(message.content, record.shown)
  } else {
    message.sender = by
    if (by.kind === 'agent' && by.forwarded) {
      const header = forwardingHeader(by.forwarded)
      const { text } = splitPromptFiles(message.content)
      if (text.startsWith(header)) message.content = withShownText(message.content, text.slice(header.length))
      else if (text.trimEnd() === header.trimEnd()) message.content = withShownText(message.content, '')
    }
  }
}

export function stampPromptSenders(messages: SessionLoadMessage[], records: Activity[]): void {
  const prompts = indexedPrompts(messages)
  const hashes = new Map(prompts.map(({ message }) => [message, rowHashes(message.content)]))
  const stampedIndices = new Set<number>()
  for (const record of records) {
    const by = record.by
    if (record.kind !== 'prompt_sent' || (by.kind !== 'agent' && by.kind !== 'automation' && by.kind !== 'service' && by.kind !== 'user')) continue
    let nearest: { index: number; message: SessionLoadMessage } | null = null
    for (const entry of prompts) {
      const { message } = entry
      const distance = Math.abs(message.timestamp - record.at)
      if (message.sender || message.author || !hashes.get(message)?.includes(record.promptHash) || distance > MATCH_WINDOW_MS) continue
      if (!nearest || distance < Math.abs(nearest.message.timestamp - record.at)) nearest = entry
    }
    if (!nearest) continue
    applySender(nearest.message, by, record)
    stampedIndices.add(nearest.index)
  }
  if (stampedIndices.size > 0) amendCachedRowsDigest(messages, serializeStampedPatch(messages, stampedIndices))
}

export async function withPromptSenders(scope: RecordScope, sessionId: string, messages: SessionLoadMessage[]): Promise<SessionLoadMessage[]> {
  const prompts = messages.filter(startsHistoryTurn)
  if (!prompts.length) return messages
  const window = {
    from: Math.min(...prompts.map((message) => message.timestamp)) - MATCH_WINDOW_MS,
    until: Math.max(...prompts.map((message) => message.timestamp)) + MATCH_WINDOW_MS,
  }
  const records = await activityFor(scope, { kind: 'session', id: sessionId }, { window, kind: 'prompt_sent' })
  if (records.length) stampPromptSenders(messages, records)
  return messages
}
