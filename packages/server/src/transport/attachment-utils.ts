import { basename, join } from 'path'
import { readFileSync, statSync } from 'fs'
import { chmod, copyFile, mkdtemp, rm, unlink } from 'fs/promises'
import { tmpdir } from 'os'
import type { Attachment } from '@solus/contracts/types'
import { heicJpegName, isHeicFile, mimeTypeFor } from '@solus/contracts/media-types'
import { attachmentFileMode, attachmentUploadPath } from '../data/assets/attachment-store'
import { MAX_WAV_INPUT_BYTES, wavBytes } from '../data/assets/wav'
import { heicToJpeg } from '../platform/heic-to-jpeg'

const AGENT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/apng', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])

export function folderPathAttachment(path: string): Attachment {
  return { id: crypto.randomUUID(), type: 'file', name: basename(path) || path, path, mimeType: 'inode/directory' }
}

export async function filePathsToAttachments(filePaths: string[], wavBucketId?: string): Promise<Attachment[]> {
  return Promise.all(filePaths.map(async (path): Promise<Attachment> => {
    const original = statSync(path)
    if (original.isDirectory()) return folderPathAttachment(path)
    const fp = await showablePath(path)
    const mime = mimeTypeFor(fp) || 'application/octet-stream'
    const isImage = AGENT_IMAGE_MIME_TYPES.has(mime)
    const stat = fp === path ? original : statSync(fp)
    let dataUrl: string | undefined
    let hostPath: string | undefined
    if (wavBucketId && stat.isFile() && stat.size <= MAX_WAV_INPUT_BYTES && /\.wav$/i.test(fp)) {
      hostPath = await storeLocalWav(wavBucketId, fp).catch(() => undefined)
    }

    if (isImage && stat.size < 2 * 1024 * 1024) {
      try {
        const buf = readFileSync(fp)
        dataUrl = `data:${mime};base64,${buf.toString('base64')}`
      } catch {}
    }

    return {
      id: crypto.randomUUID(),
      type: isImage ? 'image' : 'file',
      name: basename(fp),
      path: hostPath ?? fp,
      hostPath,
      mimeType: mime,
      dataUrl,
      size: stat.size,
    }
  }))
}

async function storeLocalWav(bucketId: string, path: string): Promise<string | undefined> {
  const size = await wavBytes(path)
  if (!size || size > MAX_WAV_INPUT_BYTES) return undefined
  const target = await attachmentUploadPath(bucketId, basename(path), 'audio/wav')
  try {
    await copyFile(path, target)
    await chmod(target, attachmentFileMode())
    return target
  } catch {
    await unlink(target).catch(() => {})
    return undefined
  }
}

async function showablePath(path: string): Promise<string> {
  if (!isHeicFile({ name: path })) return path
  const folder = await mkdtemp(join(tmpdir(), 'solus-heic-'))
  const jpegPath = join(folder, heicJpegName(basename(path)))
  if (await heicToJpeg(path, jpegPath)) return jpegPath
  await rm(folder, { recursive: true, force: true })
  return path
}
