import { mFallback, msg } from 'gt-react-native'

type MFunctionType = typeof mFallback

export function resolveQueuedEditExit(input: {
  readonly editChanged: boolean
  readonly threadDraftEmpty: boolean
}): 'kept' | 'discarded' | 'clean' {
  if (!input.editChanged) return 'clean'
  return input.threadDraftEmpty ? 'kept' : 'discarded'
}

export function queuedRunEditBlockedReason(
  input: {
    readonly openQuestionCount: number
  },
  resolve: MFunctionType = mFallback,
): string | null {
  return input.openQuestionCount > 0
    ? resolve(msg('Answer the question to edit queued messages'))
    : null
}
