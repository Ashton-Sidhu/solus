import { realpath, stat } from 'fs/promises'
import { basename, resolve } from 'path'
import { mimeTypeFor } from '@solus/contracts/media-types'
import type { PromptOptions } from '@solus/contracts/types'
import { attachmentsRoot } from '../../data/assets/attachment-store'
import { isInsideRoot } from '../../paths'

export interface PromptFileAttachment {
  path: string
  mimeType: string
  name: string
  size: number
}

const ATTACHED_FILE_LINE = /^\[Attached file: (.+)\]$/gm
const STORED_NAME_PREFIX = /^[\da-f]{24}-/

function textFileRefs(prompt: string): NonNullable<PromptOptions['fileAttachmentRefs']> {
  return [...prompt.matchAll(ATTACHED_FILE_LINE)].map(([, hostPath]) => {
    const name = basename(hostPath!).replace(STORED_NAME_PREFIX, '')
    return { hostPath: hostPath!, name, mimeType: mimeTypeFor(name) ?? 'application/octet-stream' }
  })
}

export async function resolvePromptFiles(
  options: Pick<PromptOptions, 'prompt' | 'fileAttachmentRefs'>,
  attachmentsDir?: string,
): Promise<PromptFileAttachment[] | undefined> {
  const refs = [...options.fileAttachmentRefs ?? [], ...textFileRefs(options.prompt)]
  if (refs.length === 0) return undefined
  const root = await realpath(attachmentsDir ?? attachmentsRoot()).catch(() => null)
  if (!root) return undefined
  const files = new Map<string, PromptFileAttachment>()
  for (const ref of refs) {
    const path = await realpath(resolve(ref.hostPath)).catch(() => null)
    if (!path || files.has(path) || !isInsideRoot(root, path)) continue
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) continue
    files.set(path, { path, mimeType: ref.mimeType, name: ref.name, size: info.size })
  }
  return files.size ? [...files.values()] : undefined
}
