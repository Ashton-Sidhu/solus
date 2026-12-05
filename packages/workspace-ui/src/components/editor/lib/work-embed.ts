import type { Work, WorkMeta } from '@solus/contracts/types'

export interface WorkEmbedChoice {
  workId: string
  title: string
  updatedAt: string
}

export interface WorkEmbedSource {
  works: Record<string, WorkMeta & { id: string }>
  saved: Record<string, Work>
  ensureContent(workId: string, source?: string): Promise<Work | null>
}
