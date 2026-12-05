import type { GuideAttentionKind } from '@solus/contracts/review'
import { patchFileChunks } from '../../../../lib/pierre-diff'



export type GuideDiffCommentSave = {
  id?: string
  filePath: string
  startLine: number
  endLine: number
  side: 'old' | 'new'
  selectedCode: string
  comment: string
  createdAt?: number
}

export function splitPatchByFile(patch: string): Map<string, string> {
  return new Map(patchFileChunks(patch).map((file) => [file.path, file.text]))
}

const ATTENTION_LABELS = {
  tradeoff: 'A tradeoff to weigh',
  contract: 'A contract that changes',
  product: 'A product decision',
  risk: 'A risk to accept',
  accessibility: 'An accessibility effect',
} satisfies Record<GuideAttentionKind, string>

export function attentionLabel(kind: GuideAttentionKind): string {
  return ATTENTION_LABELS[kind]
}
