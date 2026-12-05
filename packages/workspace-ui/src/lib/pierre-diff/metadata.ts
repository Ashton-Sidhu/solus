import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'

export function compactPartialHunkOffsets(file: FileDiffMetadata): FileDiffMetadata {
  if (!file.isPartial) return file

  let splitLineStart = 0
  let unifiedLineStart = 0
  const hunks = file.hunks.map((hunk) => {
    const compacted = { ...hunk, splitLineStart, unifiedLineStart }
    splitLineStart += hunk.splitLineCount
    unifiedLineStart += hunk.unifiedLineCount
    return compacted
  })

  const compacted: FileDiffMetadata = {
    ...file,
    hunks,
    splitLineCount: splitLineStart,
    unifiedLineCount: unifiedLineStart,
  }
  if (file.cacheKey) compacted.cacheKey = `${file.cacheKey}:compact-partial`
  return compacted
}

const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const SECONDARY_SEED = 0x9e3779b9
const SECONDARY_MULTIPLIER = 0x85ebca6b

function fnv1a(text: string, seed: number, multiplier: number): number {
  let hash = seed >>> 0
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, multiplier) >>> 0
  }
  return hash >>> 0
}

export function patchCacheKey(patchText: string): string {
  const primary = fnv1a(patchText, FNV_OFFSET_BASIS, FNV_PRIME).toString(36)
  const secondary = fnv1a(patchText, SECONDARY_SEED, SECONDARY_MULTIPLIER).toString(36)
  return `solus-diff:${patchText.length}:${primary}:${secondary}`
}

export function collapseHunks(
  file: FileDiffMetadata,
  omittedHunkIndexes: readonly number[],
): FileDiffMetadata {
  if (omittedHunkIndexes.length === 0) return file
  const omitted = new Set(omittedHunkIndexes)

  const additionLines: string[] = []
  const deletionLines: string[] = []
  const hunks = file.hunks
    .filter((_, index) => !omitted.has(index))
    .map((hunk) => {
      const additionLineIndex = additionLines.length
      const deletionLineIndex = deletionLines.length
      additionLines.push(
        ...file.additionLines.slice(
          hunk.additionLineIndex,
          hunk.additionLineIndex + hunk.additionCount,
        ),
      )
      deletionLines.push(
        ...file.deletionLines.slice(
          hunk.deletionLineIndex,
          hunk.deletionLineIndex + hunk.deletionCount,
        ),
      )
      return {
        ...hunk,
        additionLineIndex,
        deletionLineIndex,
        hunkContent: hunk.hunkContent.map((content) => ({
          ...content,
          additionLineIndex:
            additionLineIndex + content.additionLineIndex - hunk.additionLineIndex,
          deletionLineIndex:
            deletionLineIndex + content.deletionLineIndex - hunk.deletionLineIndex,
        })),
      }
    })

  return compactPartialHunkOffsets({
    ...file,
    hunks,
    additionLines,
    deletionLines,
    isPartial: true,
    cacheKey: file.cacheKey ? `${file.cacheKey}:collapsed-${omittedHunkIndexes.join('-')}` : undefined,
  })
}







const patchCache = new Map<string, FileDiffMetadata | null>()
const PATCH_CACHE_LIMIT = 400
const PATCH_CACHE_SOURCE_BYTES = 8 * 1024 * 1024
const PATCH_CACHE_MAX_ENTRY_BYTES = 512 * 1024
let patchCacheSourceBytes = 0

function sourceBytes(patch: string): number {
  return patch.length * 2
}

function cacheParsedPatch(patch: string, parsed: FileDiffMetadata | null): void {
  const bytes = sourceBytes(patch)
  if (bytes > PATCH_CACHE_MAX_ENTRY_BYTES) return
  while (patchCache.size >= PATCH_CACHE_LIMIT || patchCacheSourceBytes + bytes > PATCH_CACHE_SOURCE_BYTES) {
    const oldest = patchCache.keys().next().value
    if (oldest === undefined) break
    patchCache.delete(oldest)
    patchCacheSourceBytes -= sourceBytes(oldest)
  }
  patchCache.set(patch, parsed)
  patchCacheSourceBytes += bytes
}

export function clearPatchMetadataCache(): void {
  patchCache.clear()
  patchCacheSourceBytes = 0
}

export interface PatchMetadataCacheStats { entries: number; sourceBytes: number }

export function patchMetadataCacheStats(): PatchMetadataCacheStats {
  return { entries: patchCache.size, sourceBytes: patchCacheSourceBytes }
}

export function parsePatchMetadata(patchStr: string): FileDiffMetadata | null {
  let parsed = patchCache.get(patchStr)
  if (parsed === undefined) {
    try {
      const file = parsePatchFiles(patchStr, patchCacheKey(patchStr))[0]?.files[0]
      parsed = file ? compactPartialHunkOffsets(file) : null
    } catch {
      parsed = null
    }
    cacheParsedPatch(patchStr, parsed)
  }
  return parsed ? { ...parsed } : null
}

export function parsePatchFileList(patchStr: string): FileDiffMetadata[] {
  try {
    return parsePatchFiles(patchStr, patchCacheKey(patchStr))
      .flatMap((part) => part.files)
      .map((file) => compactPartialHunkOffsets(file))
  } catch {
    return []
  }
}
