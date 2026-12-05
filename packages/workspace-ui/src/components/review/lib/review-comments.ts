import type { DiffComment } from '@solus/contracts/types'
import { uuid } from '@solus/contracts/uuid'
import type { GuideDiffCommentSave } from '../../pr-review/guide/lib/guide-data'

export interface ReviewCommentStore {
  comments: DiffComment[]
  add: (comment: DiffComment) => void
  update: (id: string, text: string) => void
  remove: (id: string) => void
}

export function saveGuideComment(store: ReviewCommentStore, save: GuideDiffCommentSave): void {
  if (save.id) {
    store.update(save.id, save.comment)
    return
  }
  const existing = store.comments.find(
    (comment) =>
      comment.filePath === save.filePath &&
      comment.side === save.side &&
      comment.startLine === save.startLine &&
      comment.endLine === save.endLine,
  )
  if (existing) {
    store.update(existing.id, save.comment)
    return
  }
  store.add({
    id: uuid(),
    filePath: save.filePath,
    startLine: save.startLine,
    endLine: save.endLine,
    side: save.side,
    selectedCode: save.selectedCode,
    comment: save.comment,
    createdAt: save.createdAt ?? Date.now(),
  })
}

export function guideEmptyHint(fileCount: number): string | undefined {
  if (fileCount === 0) return undefined
  const files = `${fileCount} file${fileCount === 1 ? '' : 's'}`
  const duration =
    fileCount <= 5 ? 'well under a minute' : fileCount <= 25 ? 'about a minute' : 'a few minutes'
  return `${files} · ${duration}`
}
