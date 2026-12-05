import type { Work, WorkAnnotations, WorkRevision } from './types'

export interface WorkTransfer {
  work: Work
  previousRevisionId: number | null
  revisions: WorkRevision[]
  annotations: WorkAnnotations | null
  fingerprint: string
}
