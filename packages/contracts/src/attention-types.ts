


export type AttentionKind = 'needs_approval' | 'question' | 'finished' | 'failed'

export interface AttentionEntry {
  sessionId: string
  kind: AttentionKind
  since: number
  summary: string
  projectKey?: string
  silent?: true
}
