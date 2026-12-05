import { GIT_DIFF_FILE_BREAK_REGEX, parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'

export interface PatchFileChunk {
  path: string
  previousPath?: string
  text: string
}

function parseFileHeader(text: string): FileDiffMetadata | undefined {
  const hunkStart = text.indexOf('\n@@ ')
  try {
    return parsePatchFiles(hunkStart === -1 ? text : text.slice(0, hunkStart + 1), undefined, true)[0]?.files[0]
  } catch {
    return undefined
  }
}

export function patchFileChunks(patch: string): PatchFileChunk[] {
  const chunks: PatchFileChunk[] = []
  for (const text of patch.split(GIT_DIFF_FILE_BREAK_REGEX)) {
    if (!text.startsWith('diff --git ')) continue
    const file = parseFileHeader(text)
    if (!file?.name) continue
    chunks.push({
      path: file.name,
      previousPath: file.prevName,
      text,
    })
  }
  return chunks
}
