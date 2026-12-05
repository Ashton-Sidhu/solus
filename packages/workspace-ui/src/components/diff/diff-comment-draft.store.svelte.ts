import { createContext } from 'svelte'

export interface DraftRange {
  startLine: number
  endLine: number
  side: 'old' | 'new'
}

export class InlineCommentDraft {
  range = $state<DraftRange | null>(null)
  filePath = $state<string | null>(null)
  editingCommentId = $state<string | null>(null)
  value = $state('')

  get rangeLabel(): string | undefined {
    const r = this.range
    if (!r) return undefined
    return r.startLine === r.endLine
      ? `L${r.startLine}`
      : `L${r.startLine}–L${r.endLine}`
  }

  clear(): void {
    this.range = null
    this.filePath = null
    this.editingCommentId = null
    this.value = ''
  }
}

export const [getInlineCommentDraft, setInlineCommentDraft] =
  createContext<InlineCommentDraft>()
