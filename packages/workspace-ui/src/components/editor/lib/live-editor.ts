import { userColorIndex, type User } from '@solus/contracts/user'
import type { WorkLiveDoc } from '../../../contexts/works/work-live-doc.svelte'

export interface LiveEditorBinding {
  live: WorkLiveDoc
  user: { name: string; color: string }
}

const CARET_COLORS = ['#df6862', '#cb7f00', '#879f18', '#00ae7b', '#00abbd', '#3e96ea', '#9a7de3', '#cd6aaf'] as const

export function liveCaretUser(user: User | null): LiveEditorBinding['user'] {
  if (!user) return { name: 'Someone', color: CARET_COLORS[0] }
  return { name: user.displayName, color: CARET_COLORS[userColorIndex(user) % CARET_COLORS.length]! }
}
