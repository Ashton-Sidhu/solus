import model from '../../../resources/transcription/model.json'
import { createHash, randomUUID } from 'crypto'
import { createReadStream, createWriteStream, existsSync } from 'fs'
import { lstat, mkdir, readdir, readFile, rename, rm, truncate, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { createLogger } from './logger'
import { captureServerEvent } from './analytics'
import type { VoiceModelStatus } from '@solus/contracts/types'

const log = createLogger('main', 'model-downloader.ts')
const MODEL_NAME = model.name
const MODEL_VERSION = model.version
const MODEL_BASE_URL = process.env.SOLUS_PARAKEET_MODEL_BASE_URL
  ?? `https://releases.solus.sh/models/${MODEL_NAME}/${MODEL_VERSION}`
const INSTALL_MARKER = '.installed'

const modelsDir = join(homedir(), '.solus', 'models')
const partialPrefix = `.${MODEL_NAME}-${MODEL_VERSION}-${model.sha256}-`
const partialPath = join(modelsDir, `${partialPrefix}${process.pid}.part`)
const fallbackPath = join(modelsDir, `${partialPrefix}${process.pid}-full.part`)

// Intentionally global: this large, content-addressed, checksum-verified cache is shared across isolated runs.
export const PARAKEET_MODEL_DIR = join(modelsDir, MODEL_NAME)
export const PARAKEET_MODEL_FILE = join(PARAKEET_MODEL_DIR, model.file)

let installPromise: Promise<string> | null = null
let installController: AbortController | null = null
let status: VoiceModelStatus = { state: 'checking' }
let statusListener: ((status: VoiceModelStatus) => void) | null = null
let lastStatusEmitAt = 0

export function getVoiceModelStatus(): VoiceModelStatus {
  return { ...status }
}

export function setVoiceModelStatusListener(fn: ((status: VoiceModelStatus) => void) | null): void {
  statusListener = fn
  fn?.(getVoiceModelStatus())
}

function setStatus(next: VoiceModelStatus, options: { immediate?: boolean } = {}): void {
  status = { ...next }
  const now = Date.now()
  if (!options.immediate && status.state === 'downloading' && now - lastStatusEmitAt < 500) return
  lastStatusEmitAt = now
  statusListener?.(getVoiceModelStatus())
}

export async function isParakeetModelReady(): Promise<boolean> {
  try {
    const marker = await readFile(join(PARAKEET_MODEL_DIR, INSTALL_MARKER), 'utf8')
    return marker === MODEL_VERSION && existsSync(PARAKEET_MODEL_FILE)
  } catch {
    return false
  }
}

async function readFileInfo(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

function processHasExited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH'
  }
}

interface PartialFile {
  path: string
  size: number
}

async function inspectPartial(path: string): Promise<PartialFile> {
  const info = await readFileInfo(path)
  if (info && !info.isFile()) throw new Error('Voice model partial is not a regular file')
  return { path, size: info?.size ?? 0 }
}

async function takeOrphanedPartial(): Promise<PartialFile> {
  const candidates: PartialFile[] = []
  for (const entry of await readdir(modelsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(partialPrefix)) continue
    const owner = /^(\d+)(?:-full)?\.part$/.exec(entry.name.slice(partialPrefix.length))
    if (!owner) continue
    const pid = Number(owner[1])
    if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff || !processHasExited(pid)) continue
    candidates.push(await inspectPartial(join(modelsDir, entry.name)))
  }

  // Only take a partial after its writer exits. Rename lets one process take
  // ownership if two hosts try to resume from the same file.
  candidates.sort((left, right) => right.size - left.size)
  for (const candidate of candidates) {
    try {
      await rename(candidate.path, partialPath)
      return { path: partialPath, size: candidate.size }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
      throw error
    }
  }
  return { path: partialPath, size: 0 }
}

async function resumePartial(): Promise<PartialFile> {
  const [partial, fallback] = await Promise.all([inspectPartial(partialPath), inspectPartial(fallbackPath)])
  if (fallback.size > partial.size) return fallback
  if (partial.size > 0) return partial
  return takeOrphanedPartial()
}

function contentLength(response: Response): number | undefined {
  const header = response.headers.get('content-length')
  if (header === null) return undefined
  const bytes = Number(header)
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid voice model Content-Length')
  return bytes
}

function isIdentityResponse(response: Response): boolean {
  const encoding = response.headers.get('content-encoding')
  return encoding === null || encoding.toLowerCase() === 'identity'
}

function resumedLength(response: Response, offset: number): number | undefined {
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
  if (!range || !isIdentityResponse(response)) return undefined
  const [, first, last, size] = range
  const total = Number(size)
  const length = contentLength(response)
  if (Number(first) !== offset || Number(last) !== total - 1 || !Number.isSafeInteger(total) || total <= offset) {
    return undefined
  }
  return length === undefined || length === total - offset ? total : undefined
}

function reportDownload(receivedBytes: number, totalBytes: number | undefined, immediate = false): void {
  setStatus({ state: 'downloading', receivedBytes, totalBytes }, { immediate })
}

async function writeResponse(
  response: Response,
  partial: PartialFile,
  totalBytes: number | undefined,
  signal: AbortSignal,
): Promise<PartialFile> {
  if (!response.body) throw new Error('Voice model response has no body')

  const { path, size: offset } = partial
  let receivedBytes = offset
  let exceededLength = false
  const meter = new Transform({
    transform(chunk: Buffer, _, done) {
      receivedBytes += chunk.length
      if (totalBytes !== undefined && receivedBytes > totalBytes) {
        exceededLength = true
        done(new Error('Voice model response exceeded its declared length'))
        return
      }
      reportDownload(receivedBytes, totalBytes)
      done(null, chunk)
    },
  })

  // SAFETY: Node and the DOM describe the same WHATWG response stream with distinct type identities.
  const source = Readable.fromWeb(response.body as import('stream/web').ReadableStream<Uint8Array>)
  reportDownload(offset, totalBytes, true)
  try {
    await pipeline(source, meter, createWriteStream(path, { flags: offset ? 'a' : 'w' }), { signal })
  } catch (error) {
    // A broken transfer can leave a valid prefix. Undo bytes from a response
    // that sent more data than its headers declared.
    if (exceededLength) await truncate(path, offset)
    throw error
  }
  if (totalBytes !== undefined && receivedBytes !== totalBytes) {
    throw new Error('Voice model response ended before its declared length')
  }
  return { path, size: receivedBytes }
}

async function downloadFile(signal: AbortSignal): Promise<PartialFile> {
  const url = `${MODEL_BASE_URL}/${model.file}`
  const partial = await resumePartial()
  const offset = partial.size
  reportDownload(offset, offset ? undefined : 0, true)

  const headers = new Headers({ 'Accept-Encoding': 'identity' })
  if (offset) headers.set('Range', `bytes=${offset}-`)
  let response = await fetch(url, { headers, signal })

  if (offset && response.status === 206) {
    const total = resumedLength(response, offset)
    if (total !== undefined) return writeResponse(response, partial, total, signal)
  }
  if (offset && (response.status === 206 || response.status === 416)) {
    const range = response.headers.get('content-range')
    await response.body?.cancel()
    if (response.status === 416 && range === `bytes */${offset}`) return partial

    // Retain the old prefix until a full response is available.
    headers.delete('Range')
    response = await fetch(url, { headers, signal })
  }

  if (response.status !== 200 || !isIdentityResponse(response)) {
    await response.body?.cancel()
    throw new Error(`Download failed for ${url}: unexpected HTTP response (${response.status})`)
  }
  // Leave the saved prefix in place if this full transfer also fails.
  const path = offset && partial.path === partialPath ? fallbackPath : partialPath
  return writeResponse(response, { path, size: 0 }, contentLength(response), signal)
}

async function matchesChecksum(path: string, signal: AbortSignal): Promise<boolean> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('hex') === model.sha256
}

async function installModel(signal: AbortSignal): Promise<void> {
  // A process may exit after moving the verified model but before publishing
  // the marker. Recheck that file before opening a new connection.
  const installed = await readFileInfo(PARAKEET_MODEL_FILE)
  const hasVerifiedModel = installed?.isFile() && await matchesChecksum(PARAKEET_MODEL_FILE, signal)
  const downloaded = hasVerifiedModel ? null : await downloadFile(signal)
  if (downloaded && !await matchesChecksum(downloaded.path, signal)) {
    await rm(downloaded.path)
    throw new Error(`Checksum mismatch for ${model.file}`)
  }

  signal.throwIfAborted()
  const receivedBytes = downloaded?.size ?? installed?.size
  setStatus({ state: 'installing', receivedBytes, totalBytes: receivedBytes }, { immediate: true })
  await mkdir(PARAKEET_MODEL_DIR, { recursive: true })
  const markerPath = join(PARAKEET_MODEL_DIR, INSTALL_MARKER)
  const temporaryMarker = join(modelsDir, `${partialPrefix}${randomUUID()}.marker`)
  try {
    await writeFile(temporaryMarker, MODEL_VERSION, { encoding: 'utf8', flag: 'wx' })
    if (downloaded) await rename(downloaded.path, PARAKEET_MODEL_FILE)
    await rename(temporaryMarker, markerPath)
  } finally {
    await rm(temporaryMarker, { force: true })
  }
  // The marker is committed. Leftover partials do not make the model unusable.
  await Promise.allSettled([rm(partialPath, { force: true }), rm(fallbackPath, { force: true })])
}

async function downloadAndInstall(signal: AbortSignal): Promise<string> {
  setStatus({ state: 'checking' }, { immediate: true })
  if (await isParakeetModelReady()) {
    setStatus({ state: 'ready' }, { immediate: true })
    return PARAKEET_MODEL_DIR
  }

  try {
    await mkdir(modelsDir, { recursive: true })
    log.info('model_download_started', { model: MODEL_NAME, version: MODEL_VERSION })
    await installModel(signal)
    log.info('model_installed', { model: MODEL_NAME, version: MODEL_VERSION })
    captureServerEvent('model_installed', {})
    setStatus({ state: 'ready' }, { immediate: true })
    return PARAKEET_MODEL_DIR
  } catch (err) {
    setStatus({ state: 'error', error: err instanceof Error ? err.message : String(err) }, { immediate: true })
    throw err
  }
}

export function ensureParakeetModel(): Promise<string> {
  if (!installPromise) {
    installController = new AbortController()
    installPromise = downloadAndInstall(installController.signal).then(
      (directory) => {
        installController = null
        return directory
      },
      (error) => {
        installController = null
        installPromise = null
        throw error
      },
    )
  }
  return installPromise
}

export function retryParakeetModel(): Promise<string> {
  if (!installController) installPromise = null
  return ensureParakeetModel()
}

export function cancelParakeetModelDownload(): void {
  installController?.abort()
}
