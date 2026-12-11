import { mFallback, msg } from 'gt-react-native'
import { threadContextRecord } from '../../features/composer/context-references'
import type { ComposerContextClipboardFragment } from '../shared/composerContextClipboard'
import { hostedThreadLink } from '../shared/threadLinks'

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
  ref: { readonly hostId: string; readonly sessionId: string },
  title: string,
  resolve: MFunctionType = mFallback,
): ThreadReferenceCopyTarget {
  const record = threadContextRecord(ref, title)
  return {
    kind: 'thread',
    value: hostedThreadLink({ environmentId: ref.hostId, threadId: ref.sessionId }),
    description: record.title,
    fragment: { version: 1, source: { environmentId: ref.hostId }, records: [record] },
    clipboardTarget: 'thread',
    successTitle: resolve(msg('Thread copied')),
    failureTitle: resolve(msg('Failed to copy thread')),
  }
}
