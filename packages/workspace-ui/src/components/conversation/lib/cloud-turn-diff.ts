import { parsePatchFileList } from '../../../lib/pierre-diff'
import { diffFileStats } from '../../../lib/diffTreeAdapter'
import { splitPatchByFile } from '../../pr-review/guide/lib/guide-data'

export interface CloudTurnDiffFile {
  path: string
  additions: number
  deletions: number
  patch: string
}

export function cloudTurnDiffFiles(patch: string): CloudTurnDiffFile[] {
  const byPath = splitPatchByFile(patch)
  return parsePatchFileList(patch).map((file) => ({ path: file.name, ...diffFileStats(file), patch: byPath.get(file.name) ?? '' }))
}
