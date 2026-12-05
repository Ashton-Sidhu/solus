

export type QueuedEditExit = 'kept' | 'discarded' | 'clean'

export function queuedEditExit(input: {
  readonly changed: boolean
  readonly text: string
  readonly composerDraftEmpty: boolean
}): QueuedEditExit {
  if (!input.changed) return 'clean'
  return input.text.trim() && input.composerDraftEmpty ? 'kept' : 'discarded'
}

export const QUEUED_EDIT_EXIT_NOTICE = {
  kept: 'That message already started. Your edit is back in the composer.',
  discarded: 'That message already started, so the edit was discarded.',
} as const
