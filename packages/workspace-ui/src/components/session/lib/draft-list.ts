import { sessionTitle } from '../../../lib/sessionUtils'
import type { Session, Prompt } from '@solus/contracts/types'

export interface DraftRow {
  draftId: string
  tabId?: string
  title: string
  projectKey: string
  projectLabel: string
  groupKey: string
  codebaseId?: string
  serverId: string
  hasAttachments: boolean
}

const TITLE_LIMIT = 160

export function draftTitle(prompt: Prompt): string {
  const start = prompt.text.search(/\S/)
  if (start < 0) {
    const count = prompt.attachments.length
    return count === 1 ? '1 attachment' : `${count} attachments`
  }
  const lineEnd = prompt.text.indexOf('\n', start)
  const head = prompt.text.slice(start, lineEnd < 0 ? undefined : lineEnd)
  const collapsed = head.slice(0, TITLE_LIMIT + 1).replace(/\s+/g, ' ').trimEnd()
  return collapsed.length > TITLE_LIMIT ? `${collapsed.slice(0, TITLE_LIMIT).trimEnd()}…` : collapsed
}

export function sessionDraftTitle(session: Session): string {
  const title = sessionTitle(session)
  return !session.title || session.title === 'New Tab'
    ? title === 'New session' ? 'Draft' : title
    : title
}
