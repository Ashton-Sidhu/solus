import { sessionReferenceHref } from '@solus/contracts/session-link'
import { mFallback, msg } from 'gt-react-native'
import { threadContextRecord } from '../../features/composer/context-references'
import type { SessionRow } from '../../features/sessions/session-row'
import type { ComposerContextClipboardFragment } from '../shared/composerContextClipboard'

type MFunctionType = typeof mFallback

export interface ThreadReferenceCopyTarget {
  readonly kind: 'pull-request' | 'thread'
  readonly value: string
  readonly description: string
  readonly fragment?: ComposerContextClipboardFragment
  readonly clipboardTarget: string
  readonly successTitle: string
  readonly failureTitle: string
}

export function threadChipCopyTarget(
  row: Pick<SessionRow, 'hostId' | 'sessionId' | 'title' | 'record'>,
  resolve: MFunctionType = mFallback,
): ThreadReferenceCopyTarget {
  const record = threadContextRecord(row, row.title)
  return {
    kind: 'thread',
    value: sessionReferenceHref({
      sessionId: row.sessionId,
      provider: row.record.provider,
      title: row.title,
      cwd: row.record.cwd ?? '',
      serverId: row.hostId,
    }),
    description: record.title,
    fragment: { version: 1, source: { environmentId: row.hostId }, records: [record] },
    clipboardTarget: 'thread',
    successTitle: resolve(msg('Thread copied')),
    failureTitle: resolve(msg('Failed to copy thread')),
  }
}
