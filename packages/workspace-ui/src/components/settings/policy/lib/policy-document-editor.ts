import type { PolicyDocument, PolicyKind } from '@solus/contracts/policy'
import { mobileconfigBlocker, policyExportFile, type PolicyExportFile, type PolicyExportFormat } from '@solus/client-core/policy-export'
import { checkPolicyText, policyDifferences, policyText, type PolicyDifference, type PolicyTextCheck } from './policy-editor'


export type PendingImport =
  | { ok: true; fileName: string; text: string; differences: PolicyDifference[] }
  | { ok: false; fileName: string; issues: string[] }

export function readImport(fileName: string, text: string, current: PolicyTextCheck, kind: PolicyKind): PendingImport {
  const checked = checkPolicyText(text, kind)
  if (!checked.ok) return { ok: false, fileName, issues: checked.issues }
  return { ok: true, fileName, text: policyText(checked.document), differences: policyDifferences(current.ok ? current.document : null, checked.document) }
}

export function editDifferences(base: PolicyDocument | null, edited: PolicyTextCheck): PolicyDifference[] {
  return edited.ok ? policyDifferences(base, edited.document) : []
}

export function exportChoice(check: PolicyTextCheck, format: PolicyExportFormat): { file: PolicyExportFile } | { blocked: string } {
  if (!check.ok) return { blocked: 'Fix the issues in this document first.' }
  if (format === 'mobileconfig') {
    const blocker = mobileconfigBlocker(check.document)
    if (blocker) return { blocked: blocker }
  }
  return { file: policyExportFile(check.document, format) }
}
