import type { Message, WorkMeta } from '@solus/contracts/types'
import { buildTurns, groupMessages, itemKey, type GroupedItem, type TurnEnd } from '../../../conversation/lib/turns'

export const RECORD_ITEM_KINDS: ReadonlySet<GroupedItem['kind']> = new Set<GroupedItem['kind']>([
  'user', 'assistant', 'thought', 'question', 'secret-receipt', 'continue-host-answer', 'tool-group', 'subagent-group', 'system',
  'plan', 'document', 'artifact',
])

export type RecordRow =
  | { kind: 'item'; key: string; item: GroupedItem }
  | { kind: 'end'; key: string; end: TurnEnd }

export function recordRows(messages: Message[]): RecordRow[] {
  const rows: RecordRow[] = []
  for (const turn of buildTurns(groupMessages(messages), { running: false })) {
    for (const item of [turn.lead, ...turn.body, ...turn.tail]) {
      if (item?.kind === 'artifact-group') {
        for (const message of item.messages) rows.push({ kind: 'item', key: message.id, item: { kind: 'artifact', message } })
      } else if (item && drawsItem(item)) rows.push({ kind: 'item', key: itemKey(item), item })
    }
    if (turn.end) rows.push({ kind: 'end', key: `end-${turn.id}`, end: turn.end })
  }
  return rows
}

function drawsItem(item: GroupedItem): boolean {
  if (!RECORD_ITEM_KINDS.has(item.kind)) return false
  return item.kind !== 'system' || !!item.message.content.trim() || !!item.message.compaction || !!item.message.updateLine
}

export function artifactIsReadable(artifact: NonNullable<Message['artifact']>): boolean {
  return artifact.kind === 'html' && !!artifact.html
}

export interface RecordDocument {
  workId: string
  title: string
  workType: WorkMeta['type']
  contentVersion?: number
  isReadable: boolean
}

export function recordDocuments(messages: Message[], workFor: (workId: string) => Pick<WorkMeta, 'title' | 'type'> | undefined): RecordDocument[] {
  const documents: RecordDocument[] = []
  for (const message of messages) {
    const ref = message.workRef
    if (!ref?.workId) continue
    const work = workFor(ref.workId)
    documents.push({
      workId: ref.workId,
      title: work?.title ?? ref.title ?? 'Untitled document',
      workType: work?.type ?? ref.workType ?? 'doc',
      contentVersion: ref.contentVersion,
      isReadable: !!work,
    })
  }
  return documents
}
