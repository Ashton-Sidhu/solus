import type { FileDiffMetadata } from '@pierre/diffs'
import { prepareFileTreeInput } from '@pierre/trees'
import { toTreeDisplayPath } from './diffTreeAdapter'

export function orderDiffFiles(files: FileDiffMetadata[]): FileDiffMetadata[] {
  const fileByDisplayPath = new Map(
    files.map((file) => [toTreeDisplayPath(file.name), file]),
  )
  const prepared = prepareFileTreeInput([...fileByDisplayPath.keys()], {
    flattenEmptyDirectories: true,
  })
  return prepared.paths.map((path) => fileByDisplayPath.get(path)!)
}
