import { parsePatchFileList } from '../../../lib/pierre-diff'
import { diffFileStats } from '../../../lib/diffTreeAdapter'
import { splitPatchByFile } from '../../pr-review/guide/lib/guide-data'

export interface VersionDiffFile {
  path: string
  additions: number
  deletions: number
  patch: string
}

export function versionDiffFiles(patch: string): VersionDiffFile[] {
  if (!patch) return []
  const patchByPath = splitPatchByFile(patch)
  return parsePatchFileList(patch).map((file) => ({ path: file.name, ...diffFileStats(file), patch: patchByPath.get(file.name) ?? '' }))
}
