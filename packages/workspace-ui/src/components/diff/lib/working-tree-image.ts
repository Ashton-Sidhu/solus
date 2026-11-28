import type { FileDiffMetadata } from '@pierre/diffs'
import { hostPathSeparator, isAbsoluteHostPath } from '@solus/contracts/host-path'
import { mediaTypeFor } from '@solus/contracts/media-types'
import type { DiffScope } from '@solus/contracts/types'

/** Git paths in these patches are relative to the root of the selected checkout. */
export function workingTreeImagePath(
  scope: DiffScope['kind'],
  root: string,
  file: Pick<FileDiffMetadata, 'name' | 'type' | 'hunks'>,
): string | null {
  if (scope !== 'branch' && scope !== 'working-tree') return null
  if (file.type === 'deleted' || file.hunks.length > 0 || mediaTypeFor(file.name)?.kind !== 'image') return null
  if (!isAbsoluteHostPath(root)) return null

  const separator = hostPathSeparator(root)
  const segments = file.name.split('/')
  if (segments.some((part) => !part || part === '.' || part === '..' || (separator === '\\' && /[\\:]/.test(part)))) {
    return null
  }
  const prefix = root.endsWith(separator) ? root : root + separator
  return prefix + segments.join(separator)
}
