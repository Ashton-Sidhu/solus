import rawModels from '../../../resources/transcription/models.json'
import { createHash, randomUUID } from 'crypto'
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'fs'
import { lstat, mkdir, readdir, readFile, rename, rm, truncate, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { createLogger } from './logger'
import { captureServerEvent } from './analytics'
import { getVoiceModelId, setVoiceModelId } from './host/settings'
import { z } from 'zod'
import { DEFAULT_VOICE_MODEL_ID, voiceModelIdSchema, type VoiceModelId, type VoiceModelOption, type VoiceModelStatus } from '@solus/contracts/types'

const voiceModelManifestEntrySchema = z.object({
  id: voiceModelIdSchema,
  name: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  version: z.string().min(1),
  file: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  source: z.string().url(),
  default: z.boolean().optional(),
})
type VoiceModelManifestEntry = z.infer<typeof voiceModelManifestEntrySchema>

const log = createLogger('main', 'model-downloader.ts')
const INSTALL_MARKER = '.installed'
const modelsDir = join(homedir(), '.solus', 'models')

const VOICE_MODELS: readonly VoiceModelManifestEntry[] = z.array(voiceModelManifestEntrySchema).parse(rawModels)
const VOICE_MODELS_BY_ID = new Map<VoiceModelId, VoiceModelManifestEntry>(
  VOICE_MODELS.map((entry) => [entry.id, entry]),
)

function modelEntry(id: VoiceModelId = getVoiceModelId()): VoiceModelManifestEntry {
  return VOICE_MODELS_BY_ID.get(id) ?? VOICE_MODELS_BY_ID.get(DEFAULT_VOICE_MODEL_ID)!
}

export function voiceModelDir(id: VoiceModelId = getVoiceModelId()): string {
  return join(modelsDir, modelEntry(id).name)
}

export function voiceModelFile(id: VoiceModelId = getVoiceModelId()): string {
  const entry = modelEntry(id)
  return join(modelsDir, entry.name, entry.file)
}

export const PARAKEET_MODEL_DIR = voiceModelDir(DEFAULT_VOICE_MODEL_ID)
export const PARAKEET_MODEL_FILE = voiceModelFile(DEFAULT_VOICE_MODEL_ID)

function partialPrefixFor(entry: VoiceModelManifestEntry): string {
  return `.${entry.name}-${entry.version}-${entry.sha256}-`
}

function partialPathsFor(entry: VoiceModelManifestEntry) {
  const prefix = partialPrefixFor(entry)
  return {
    prefix,
    partialPath: join(modelsDir, `${prefix}${process.pid}.part`),
    fallbackPath: join(modelsDir, `${prefix}${process.pid}-full.part`),
  }
}

function downloadUrlsFor(entry: VoiceModelManifestEntry): string[] {
  const override = process.env.SOLUS_VOICE_MODEL_BASE_URL ?? process.env.SOLUS_PARAKEET_MODEL_BASE_URL
  if (override) {
    return [`${override.replace(/\/+$/, '')}/${entry.file}`]
  }
  const primary = `https://releases.solus.sh/models/${entry.name}/${entry.version}/${entry.file}`
  return entry.source && entry.source !== primary ? [primary, entry.source] : [primary]
}

function isModelInstalledSync(entry: VoiceModelManifestEntry): boolean {
  const dir = join(modelsDir, entry.name)
  const file = join(dir, entry.file)
  const markerPath = join(dir, INSTALL_MARKER)
  if (!existsSync(file) || !existsSync(markerPath)) return false
  try {
    return readFileSync(markerPath, 'utf8') === entry.version
  } catch {
    return false
  }
}

export function hasInstalledVoiceModel(): boolean {
  return VOICE_MODELS.some(isModelInstalledSync)
}

export { getVoiceModelId as getActiveVoiceModelId }

export function getActiveVoiceModelFile(): string {
  return voiceModelFile(getVoiceModelId())
}

export function getVoiceModelLabel(id: VoiceModelId = getVoiceModelId()): string {
  return modelEntry(id).label
}

function listVoiceModelOptions(): VoiceModelOption[] {
  return VOICE_MODELS.map((entry) => {
    const option: VoiceModelOption = {
      id: entry.id,
      label: entry.label,
      description: entry.description,
      sizeBytes: entry.sizeBytes,
      installed: isModelInstalledSync(entry),
    }
    if (entry.default) option.default = true
    return option
  })
}

let installPromise: Promise<string> | null = null
let installModelId: VoiceModelId | null = null
let installController: AbortController | null = null
let status: Omit<VoiceModelStatus, 'modelId' | 'models'> = { state: 'checking' }
let statusListener: ((status: VoiceModelStatus) => void) | null = null
let lastStatusEmitAt = 0

export function getVoiceModelStatus(): VoiceModelStatus {
  return {
    ...status,
    modelId: getVoiceModelId(),
    models: listVoiceModelOptions(),
  }
}

export function setVoiceModelStatusListener(fn: ((status: VoiceModelStatus) => void) | null): void {
  statusListener = fn
  fn?.(getVoiceModelStatus())
}

function setStatus(next: Omit<VoiceModelStatus, 'modelId' | 'models'>, options: { immediate?: boolean } = {}): void {
  status = { ...next }
  const now = Date.now()
  if (!options.immediate && status.state === 'downloading' && now - lastStatusEmitAt < 500) return
  lastStatusEmitAt = now
  statusListener?.(getVoiceModelStatus())
}

export async function isVoiceModelReady(id: VoiceModelId = getVoiceModelId()): Promise<boolean> {
  const entry = modelEntry(id)
  const dir = join(modelsDir, entry.name)
  const file = join(dir, entry.file)
  try {
    const marker = await readFile(join(dir, INSTALL_MARKER), 'utf8')
    return marker === entry.version && existsSync(file)
  } catch {
    return false
  }
}

export function isParakeetModelReady(): Promise<boolean> {
  return isVoiceModelReady(DEFAULT_VOICE_MODEL_ID)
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

async function takeOrphanedPartial(entry: VoiceModelManifestEntry): Promise<PartialFile> {
  const { prefix, partialPath } = partialPathsFor(entry)
  const candidates: PartialFile[] = []
  for (const dirEntry of await readdir(modelsDir, { withFileTypes: true })) {
    if (!dirEntry.isFile() || !dirEntry.name.startsWith(prefix)) continue
    const owner = /^(\d+)(?:-full)?\.part$/.exec(dirEntry.name.slice(prefix.length))
    if (!owner) continue
    const pid = Number(owner[1])
    if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff || !processHasExited(pid)) continue
    candidates.push(await inspectPartial(join(modelsDir, dirEntry.name)))
  }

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

async function resumePartial(entry: VoiceModelManifestEntry): Promise<PartialFile> {
  const { partialPath, fallbackPath } = partialPathsFor(entry)
  const [partial, fallback] = await Promise.all([inspectPartial(partialPath), inspectPartial(fallbackPath)])
  if (fallback.size > partial.size) return fallback
  if (partial.size > 0) return partial
  return takeOrphanedPartial(entry)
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

  const source = Readable.from(response.body)
  reportDownload(offset, totalBytes, true)
  try {
    await pipeline(source, meter, createWriteStream(path, { flags: offset ? 'a' : 'w' }), { signal })
  } catch (error) {
    if (exceededLength) await truncate(path, offset)
    throw error
  }
  if (totalBytes !== undefined && receivedBytes !== totalBytes) {
    throw new Error('Voice model response ended before its declared length')
  }
  return { path, size: receivedBytes }
}

async function fetchUnranged(url: string, headers: Headers, signal: AbortSignal): Promise<Response | null> {
  headers.delete('Range')
  const response = await fetch(url, { headers, signal })
  if (response.status === 404) {
    await response.body?.cancel()
    return null
  }
  return response
}

async function downloadFromUrl(url: string, entry: VoiceModelManifestEntry, signal: AbortSignal): Promise<PartialFile | null> {
  const { partialPath, fallbackPath } = partialPathsFor(entry)
  const partial = await resumePartial(entry)
  const offset = partial.size
  reportDownload(offset, entry.sizeBytes, true)

  const headers = new Headers({ 'Accept-Encoding': 'identity' })
  if (offset) headers.set('Range', `bytes=${offset}-`)
  let response: Response | null = await fetch(url, { headers, signal })
  if (response.status === 404) {
    await response.body?.cancel()
    return null
  }

  if (offset && response.status === 206) {
    const total = resumedLength(response, offset)
    if (total !== undefined) return writeResponse(response, partial, total, signal)
  }
  if (offset && (response.status === 206 || response.status === 416)) {
    const range = response.headers.get('content-range')
    await response.body?.cancel()
    if (response.status === 416 && range === `bytes */${offset}`) return partial
    response = await fetchUnranged(url, headers, signal)
    if (!response) return null
  }

  if (response.status !== 200 || !isIdentityResponse(response)) {
    await response.body?.cancel()
    throw new Error(`Download failed for ${url}: unexpected HTTP response (${response.status})`)
  }
  const path = offset && partial.path === partialPath ? fallbackPath : partialPath
  return writeResponse(response, { path, size: 0 }, contentLength(response) ?? entry.sizeBytes, signal)
}

async function downloadFile(entry: VoiceModelManifestEntry, signal: AbortSignal): Promise<PartialFile> {
  const urls = downloadUrlsFor(entry)
  for (let i = 0; i < urls.length; i++) {
    const result = await downloadFromUrl(urls[i]!, entry, signal)
    if (result) return result
  }
  throw new Error(`Download failed for ${urls[0]}: unexpected HTTP response (404)`)
}

async function matchesChecksum(path: string, expectedSha256: string, signal: AbortSignal): Promise<boolean> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('hex') === expectedSha256
}

async function installModel(entry: VoiceModelManifestEntry, signal: AbortSignal): Promise<void> {
  const dir = join(modelsDir, entry.name)
  const file = join(dir, entry.file)
  const { prefix, partialPath, fallbackPath } = partialPathsFor(entry)

  const installed = await readFileInfo(file)
  const hasVerifiedModel = installed?.isFile() && await matchesChecksum(file, entry.sha256, signal)
  const downloaded = hasVerifiedModel ? null : await downloadFile(entry, signal)
  if (downloaded && !await matchesChecksum(downloaded.path, entry.sha256, signal)) {
    await rm(downloaded.path)
    throw new Error(`Checksum mismatch for ${entry.file}`)
  }

  signal.throwIfAborted()
  const receivedBytes = downloaded?.size ?? installed?.size
  setStatus({ state: 'installing', receivedBytes, totalBytes: receivedBytes }, { immediate: true })
  await mkdir(dir, { recursive: true })
  const markerPath = join(dir, INSTALL_MARKER)
  const temporaryMarker = join(modelsDir, `${prefix}${randomUUID()}.marker`)
  try {
    await writeFile(temporaryMarker, entry.version, { encoding: 'utf8', flag: 'wx' })
    if (downloaded) await rename(downloaded.path, file)
    await rename(temporaryMarker, markerPath)
  } finally {
    await rm(temporaryMarker, { force: true })
  }
  await Promise.allSettled([rm(partialPath, { force: true }), rm(fallbackPath, { force: true })])
}

async function downloadAndInstall(entry: VoiceModelManifestEntry, signal: AbortSignal): Promise<string> {
  const dir = join(modelsDir, entry.name)
  setStatus({ state: 'checking' }, { immediate: true })
  if (await isVoiceModelReady(entry.id)) {
    if (getVoiceModelId() === entry.id) setStatus({ state: 'ready' }, { immediate: true })
    return dir
  }

  try {
    await mkdir(modelsDir, { recursive: true })
    log.info('model_download_started', { model: entry.name, version: entry.version })
    await installModel(entry, signal)
    log.info('model_installed', { model: entry.name, version: entry.version })
    captureServerEvent('model_installed', { model: entry.name })
    if (getVoiceModelId() === entry.id) setStatus({ state: 'ready' }, { immediate: true })
    return dir
  } catch (err) {
    if (signal.aborted || getVoiceModelId() !== entry.id) throw err
    setStatus({ state: 'error', error: err instanceof Error ? err.message : String(err) }, { immediate: true })
    throw err
  }
}

export function ensureVoiceModel(id: VoiceModelId = getVoiceModelId()): Promise<string> {
  const entry = modelEntry(id)
  if (installPromise && installModelId === entry.id) return installPromise
  if (installController && installModelId !== entry.id) {
    installController.abort()
    installController = null
    installPromise = null
    installModelId = null
  }
  const controller = new AbortController()
  installController = controller
  installModelId = entry.id
  const promise = downloadAndInstall(entry, controller.signal).then(
    (directory) => {
      if (installController === controller) {
        installController = null
      }
      return directory
    },
    (error) => {
      if (installController === controller) {
        installController = null
        installPromise = null
        installModelId = null
      }
      throw error
    },
  )
  installPromise = promise
  return promise
}

export function selectVoiceModel(id: VoiceModelId): VoiceModelStatus {
  const entry = modelEntry(id)
  const previous = getVoiceModelId()
  if (previous !== entry.id) {
    if (installController) {
      installController.abort()
      installController = null
    }
    installPromise = null
    installModelId = null
    setVoiceModelId(entry.id)
  }
  if (isModelInstalledSync(entry)) {
    setStatus({ state: 'ready' }, { immediate: true })
    return getVoiceModelStatus()
  }
  setStatus({ state: 'checking' }, { immediate: true })
  void ensureVoiceModel(entry.id).catch(() => {})
  return getVoiceModelStatus()
}

export function retryVoiceModel(): Promise<string> {
  if (!installController) {
    installPromise = null
    installModelId = null
  }
  return ensureVoiceModel(getVoiceModelId())
}

export function cancelVoiceModelDownload(): void {
  installController?.abort()
}

export const ensureParakeetModel = ensureVoiceModel
export const retryParakeetModel = retryVoiceModel
export const cancelParakeetModelDownload = cancelVoiceModelDownload
