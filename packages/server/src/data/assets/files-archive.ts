import { randomUUID } from 'crypto'
import { realpath } from 'fs/promises'
import { basename, join } from 'path'
import { ZipWriter } from '@zip.js/zip.js'
import { z } from 'zod'
import { mediaTypeFor } from '@solus/contracts/media-types'
import type { ProjectFilesArchiveResult } from '@solus/contracts/rpc'
import { getAssetSigningSecret, readSignedToken, signToken } from '../../admission/signed-token'
import type { Actor } from '../../admission/actor'
import { listIndexedProjectFiles } from '../../files/project-listing'
import { streamUntilAborted, webStreamOf } from '../../files/web-stream'
import { createLogger } from '../../logger'
import { isInsideRoot } from '../../paths'
import { assertDownloadable, contentDisposition, openPinnedFile } from './assets'

const log = createLogger('main', 'files-archive')

/** The client starts the download at once. The host holds the file list only for that long, not for the life of an asset URL. */
const ARCHIVE_URL_TTL_MS = 10 * 60 * 1000
const FILE_CHECKS_AT_ONCE = 32
export const MAX_ARCHIVE_PATHS = 25_000

interface ArchivedFile {
  entryName: string
  path: string
  uploadFile: { dev: number; ino: number }
  modifiedAt: Date
}

interface FilesArchive {
  name: string
  files: ArchivedFile[]
}

const archives = new Map<string, FilesArchive>()

const archiveTokenSchema = z.object({ archiveId: z.string(), expiresAt: z.number().int() }).strict()

function isFolder(path: string): boolean {
  return path.endsWith('/')
}

function parentFolderOf(path: string): string {
  const bare = isFolder(path) ? path.slice(0, -1) : path
  return bare.slice(0, bare.lastIndexOf('/') + 1)
}

/** Entry names start here, so an archive of one deep folder does not open to a chain of its parents. */
function sharedParentOf(paths: readonly string[]): string {
  let shared = parentFolderOf(paths[0])
  for (const path of paths) {
    while (!path.startsWith(shared) || path === shared) shared = parentFolderOf(shared)
  }
  return shared
}

function archiveName(paths: readonly string[], sharedParent: string, root: string): string {
  if (paths.length === 1) return `${basename(paths[0])}.zip`
  return `${basename(sharedParent) || basename(root) || 'files'}-selection.zip`
}

async function filesIn(root: string, paths: readonly string[], includeLinkedDirectories: boolean) {
  const files = new Set(paths.filter((path) => !isFolder(path)))
  const folders = new Set(paths.filter(isFolder))
  if (!folders.size) return { files: [...files], isTruncated: false }
  const listing = await listIndexedProjectFiles(root, false, includeLinkedDirectories)
  if (!listing.ok) throw new Error(listing.error)
  for (const file of listing.files) {
    for (let folder = parentFolderOf(file); folder; folder = parentFolderOf(folder)) {
      if (!folders.has(folder)) continue
      files.add(file)
      break
    }
  }
  return { files: [...files], isTruncated: listing.truncated }
}

export async function createFilesArchive(
  actor: Actor,
  request: { checkout: string; paths: string[]; scope: string | null },
): Promise<ProjectFilesArchiveResult> {
  const root = await realpath(request.checkout)
  const scope = request.scope ? await realpath(request.scope).catch(() => '') : request.scope
  const { files: requested, isTruncated } = await filesIn(root, request.paths, scope === null)
  if (!requested.length) throw new Error('This selection has no files to save.')

  const sharedParent = sharedParentOf(request.paths)
  const check = async (name: string): Promise<ArchivedFile | null> => {
    try {
      const path = join(root, name)
      if (!isInsideRoot(root, path)) return null
      const target = await realpath(path)
      const file = await assertDownloadable(actor, { path, target }, { checkout: root, root, scope })
      const pinned = { path: target, uploadFile: { dev: file.dev, ino: file.ino } }
      const handle = await openPinnedFile(pinned)
      if (!handle) return null
      await handle.close()
      return { ...pinned, entryName: name.slice(sharedParent.length), modifiedAt: file.mtime }
    } catch {
      return null
    }
  }

  const files: ArchivedFile[] = []
  const skipped: string[] = []
  for (let offset = 0; offset < requested.length; offset += FILE_CHECKS_AT_ONCE) {
    const names = requested.slice(offset, offset + FILE_CHECKS_AT_ONCE)
    const checked = await Promise.all(names.map(check))
    checked.forEach((file, index) => file ? files.push(file) : skipped.push(names[index]))
  }
  if (!files.length) throw new Error('The host could not read any of the selected files.')

  const archiveId = randomUUID()
  const name = archiveName(request.paths, sharedParent, root)
  archives.set(archiveId, { name, files })
  setTimeout(() => archives.delete(archiveId), ARCHIVE_URL_TTL_MS).unref()
  log.info('files_archive_created', { archiveId, fileCount: files.length, skippedCount: skipped.length })
  const expiresAt = Date.now() + ARCHIVE_URL_TTL_MS
  const token = signToken({ archiveId, expiresAt } satisfies z.infer<typeof archiveTokenSchema>, getAssetSigningSecret())
  return { relativeUrl: `/api/assets/${token}`, expiresAt, name, fileCount: files.length, skipped, isTruncated }
}

export function readFilesArchiveToken(token: string, secret: Buffer): z.infer<typeof archiveTokenSchema> | null {
  return readSignedToken(token, secret, archiveTokenSchema)
}

async function writeZip(files: readonly ArchivedFile[], writable: WritableStream<Uint8Array>): Promise<void> {
  const zip = new ZipWriter(writable, { useWebWorkers: false })
  for (const file of files) {
    const handle = await openPinnedFile(file)
    if (!handle) throw new Error('A selected file is no longer available.')
    try {
      await zip.add(file.entryName, webStreamOf(handle.createReadStream({ autoClose: false })), {
        lastModDate: file.modifiedAt,
        // Images and video are already compressed.
        ...(mediaTypeFor(file.path) && { level: 0 }),
      })
    } finally {
      await handle.close()
    }
  }
  await zip.close()
}

async function* zipBytes(files: readonly ArchivedFile[]): AsyncGenerator<Uint8Array> {
  let fail = (_error: Error) => {}
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
    start(controller) {
      fail = (error) => controller.error(error)
    },
  })
  // A failure must break the download: an archive that ends early without an error looks complete.
  writeZip(files, writable).catch((error) => fail(error))
  yield* readable
}

export function serveFilesArchive(
  { archiveId, expiresAt }: z.infer<typeof archiveTokenSchema>,
  request: { method: string; signal?: AbortSignal },
): Response {
  const archive = expiresAt > Date.now() ? archives.get(archiveId) : undefined
  if (!archive) return new Response('This download has expired', { status: 404 })
  const headers = {
    'Content-Type': 'application/zip',
    'Content-Disposition': contentDisposition('attachment', archive.name),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (request.method === 'HEAD') return new Response(null, { headers })
  return new Response(streamUntilAborted(zipBytes(archive.files), request.signal), { headers })
}
