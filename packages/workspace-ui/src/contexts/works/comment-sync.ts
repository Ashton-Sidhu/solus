import type { PlanComment } from '@solus/contracts/types'

export function reconcileComments(target: PlanComment[], next: readonly PlanComment[]): void {
  const wanted = new Set(next.map((comment) => comment.id))
  for (let index = target.length - 1; index >= 0; index--) {
    if (!wanted.has(target[index]!.id)) target.splice(index, 1)
  }
  next.forEach((incoming, index) => {
    const at = target.findIndex((comment) => comment.id === incoming.id)
    if (at === -1) {
      target.splice(index, 0, { ...incoming })
      return
    }
    if (at !== index) {
      const [moved] = target.splice(at, 1)
      target.splice(index, 0, moved!)
    }
    assignChanged(target[index]!, incoming)
  })
}

const COMMENT_FIELDS: readonly (keyof PlanComment)[] = [
  'id', 'selectedText', 'comment', 'textOffset', 'pin',
  'author', 'createdAt', 'resolvedAt', 'resolvedBy', 'replies', 'readAt', 'readBy',
]

function assignChanged(current: PlanComment, incoming: PlanComment): void {
  for (const field of COMMENT_FIELDS) {
    if (incoming[field] === undefined) {
      if (current[field] !== undefined) delete current[field]
      continue
    }
    if (JSON.stringify(current[field]) !== JSON.stringify(incoming[field])) assignField(current, incoming, field)
  }
}

function assignField<K extends keyof PlanComment>(target: PlanComment, source: PlanComment, field: K): void {
  target[field] = source[field]
}
