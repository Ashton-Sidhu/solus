import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, type Stats } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { createLogger } from '../../../logger'
import { ANTIGRAVITY_APP_DATA_DIR } from './antigravity-auth'
import { AntigravityChildRecords } from './antigravity-child-work'
import { managedPath } from './antigravity-turn-outcome'

const log = createLogger('AntigravitySessionFiles', 'antigravity-session-files.ts')

const SESSION_ID = /^[\w-]+$/
const DATABASE_PATH = new RegExp(`^${ANTIGRAVITY_APP_DATA_DIR}/conversations/([\\w-]+)\\.db$`)
const TRANSCRIPT_TAIL_BYTES = 256 * 1024
const PENDING_REPLY_TAIL_BYTES = 64 * 1024
const MAX_INBOX_FILES = 256
const MAX_INBOX_FILE_BYTES = 1024 * 1024
const HIGH_PRIORITY = 'MESSAGE_PRIORITY_HIGH'
const LOW_PRIORITY = 'MESSAGE_PRIORITY_LOW'
const MAX_CACHED_SESSIONS = 16
const MAX_METADATA_BYTES = 1024 * 1024
const TRAJECTORY_WORKSPACES = 1
const WORKSPACE_URI = 1
const TRAJECTORY_SESSION_ID = 6
const TRAJECTORY_WORKSPACE_URIS = 7
const TASK_ID = /^(?:([\w-]+)\/)?(task-(\d{1,9}))$/
const STEP_TOOL_CALL = 4
const TOOL_CALL_ID = 1
const TASK_DETAILS_ID = 1
const transcriptStepSchema = z.looseObject({ type: z.string(), model: z.string().optional().catch(undefined), content: z.string().optional().catch(undefined) })
const readReceiptsSchema = z.record(z.string(), z.boolean())
const inboxMessageSchema = z.looseObject({ id: z.string().optional().catch(undefined), priority: z.string().optional().catch(undefined) })
const metadataRowSchema = z.object({ data: z.instanceof(Uint8Array) })
const taskRowSchema = z.object({ metadata: z.instanceof(Uint8Array), task: z.instanceof(Uint8Array) })

export type AntigravityStorageArea = 'conversations' | 'brain' | 'annotations'

export function antigravityStorageRoot(profile: string, area: AntigravityStorageArea, retainedStorage?: string): string | null {
  const root = realpathOrNull(profile)
  const appData = root ? managedPath(root, [ANTIGRAVITY_APP_DATA_DIR], 'directory') : null
  if (!appData) return null
  const link = join(appData.path, area)
  if (!lstatOrNull(link)?.isSymbolicLink()) return appData.path
  const home = retainedStorage === undefined ? null : realpathOrNull(dirname(retainedStorage))
  const retained = home ? managedPath(home, [basename(retainedStorage!)], 'directory') : null
  const target = retained ? managedPath(retained.path, [area], 'directory') : null
  return target && realpathOrNull(link) === target.path ? retained!.path : null
}

export function antigravityHasSession(profile: string, agentSessionId: string, retainedStorage?: string): boolean {
  const storage = antigravityStorageRoot(profile, 'conversations', retainedStorage)
  return SESSION_ID.test(agentSessionId) && !!storage && managedPath(storage, ['conversations', `${agentSessionId}.db`], 'file') !== null
}

export async function exportAntigravitySession(profile: string, agentSessionId: string, outDir: string, retainedStorage?: string): Promise<Array<{ relativePath: string; path: string }>> {
  if (!SESSION_ID.test(agentSessionId)) return []
  const conversations = antigravityStorageRoot(profile, 'conversations', retainedStorage)
  const database = conversations ? managedPath(conversations, ['conversations', `${agentSessionId}.db`], 'file') : null
  if (!database) return []
  const staging = `${outDir}.${randomUUID()}`
  try {
    const databaseRelative = `${ANTIGRAVITY_APP_DATA_DIR}/conversations/${agentSessionId}.db`
    await mkdir(join(staging, dirname(databaseRelative)), { recursive: true, mode: 0o700 })
    const source = new DatabaseSync(database.path, { readOnly: true })
    try {
      source.exec(`VACUUM INTO '${join(staging, databaseRelative).replaceAll("'", "''")}'`)
    } finally {
      source.close()
    }
    const files = [databaseRelative]
    const brainStorage = antigravityStorageRoot(profile, 'brain', retainedStorage)
    const brain = brainStorage ? managedPath(brainStorage, ['brain', agentSessionId], 'directory') : null
    if (brain) {
      for (const path of await filesUnder(brain.path)) {
        const relativePath = `${ANTIGRAVITY_APP_DATA_DIR}/brain/${agentSessionId}/${relative(brain.path, path).split(sep).join('/')}`
        await mkdir(join(staging, dirname(relativePath)), { recursive: true, mode: 0o700 })
        await copyFile(path, join(staging, relativePath))
        files.push(relativePath)
      }
    }
    await rm(outDir, { recursive: true, force: true })
    await mkdir(dirname(outDir), { recursive: true, mode: 0o700 })
    await rename(staging, outDir)
    return files.map((relativePath) => ({ relativePath, path: join(outDir, ...relativePath.split('/')) }))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export function antigravitySessionOfFile(relativePath: string): string | null {
  return DATABASE_PATH.exec(relativePath)?.[1] ?? null
}

async function filesUnder(root: string): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) files.push(...await filesUnder(path))
    else if (entry.isFile()) files.push(path)
  }
  return files
}

export function readAntigravityExecutedModel(brainStorage: string | null, agentSessionId: string): string | undefined {
  if (!brainStorage || !SESSION_ID.test(agentSessionId)) return undefined
  const lines = readTranscriptTail(brainStorage, agentSessionId, TRANSCRIPT_TAIL_BYTES)?.text.split('\n') ?? []
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const step = parseJsonAs(transcriptStepSchema, lines[index]!)
    if (!step) continue
    if (step.type === 'USER_INPUT') return undefined
    const model = step.type === 'PLANNER_RESPONSE' ? step.model?.trim() : undefined
    if (model) return model
  }
  return undefined
}

export function readAntigravityPendingReply(brainStorage: string | null, agentSessionId: string): boolean {
  if (!brainStorage || !SESSION_ID.test(agentSessionId)) return false
  return hasUnreadWake(brainStorage, agentSessionId) || endsWithWake(brainStorage, agentSessionId) || hasChildAtWork(brainStorage, agentSessionId)
}

function hasUnreadWake(storage: string, sessionId: string): boolean {
  const folder = ['brain', sessionId, '.system_generated', 'messages']
  const inbox = managedPath(storage, folder, 'directory')
  if (!inbox) return false
  let names: string[]
  try {
    names = readdirSync(inbox.path).filter((name) => name.endsWith('.json') && name !== 'read.json')
  } catch {
    return false
  }
  if (names.length === 0 || names.length > MAX_INBOX_FILES) return false
  const receipts = readReceipts(storage, folder)
  if (!receipts) return false
  return names.some((name) => {
    if (receipts[name.slice(0, -5)] === true) return false
    const message = parseJsonAs(inboxMessageSchema, readSmallFile(storage, [...folder, name]))
    return !!message && (message.id === undefined || receipts[message.id] !== true) && message.priority === HIGH_PRIORITY
  })
}

function readReceipts(storage: string, folder: string[]): Record<string, boolean> | null {
  if (!lstatOrNull(join(storage, ...folder, 'read.json'))) return {}
  return parseJsonAs(readReceiptsSchema, readSmallFile(storage, [...folder, 'read.json'])) ?? null
}

function endsWithWake(storage: string, sessionId: string): boolean {
  for (const limit of [PENDING_REPLY_TAIL_BYTES, TRANSCRIPT_TAIL_BYTES]) {
    const tail = readTranscriptTail(storage, sessionId, limit)
    if (tail === null) return false
    const text = tail.text.replace(/[\r\n]+$/, '')
    const newline = text.lastIndexOf('\n')
    if (newline === -1 && !tail.whole) continue
    const step = parseJsonAs(transcriptStepSchema, text.slice(newline + 1))
    if (step?.type !== 'SYSTEM_MESSAGE') return false
    const content = step.content
    return content === undefined || content.includes(`priority=${HIGH_PRIORITY}`) || !content.includes(`priority=${LOW_PRIORITY}`)
  }
  return false
}

const childRecords = new Map<string, AntigravityChildRecords>()

function hasChildAtWork(storage: string, sessionId: string): boolean {
  const key = `${storage}\0${sessionId}`
  let records = childRecords.get(key)
  if (records) childRecords.delete(key)
  else records = new AntigravityChildRecords(storage, sessionId)
  childRecords.set(key, records)
  if (childRecords.size > MAX_CACHED_SESSIONS) childRecords.delete(childRecords.keys().next().value!)
  return records.childIds().some((childId) => records.stateOf(childId) === 'working' && records.launchOf(childId) !== null)
}

function readSmallFile(storage: string, segments: string[]): string | null {
  const file = managedPath(storage, segments, 'file')
  if (!file || file.info.size > MAX_INBOX_FILE_BYTES) return null
  try {
    return readFileSync(file.path, 'utf8')
  } catch {
    return null
  }
}

function readTranscriptTail(storage: string, sessionId: string, limit: number): { text: string; whole: boolean } | null {
  const transcript = managedPath(storage, ['brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl'], 'file')
  if (!transcript) return null
  let descriptor: number | null = null
  try {
    descriptor = openSync(transcript.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    const size = fstatSync(descriptor).size
    const start = Math.max(0, size - limit)
    const buffer = Buffer.alloc(size - start)
    const read = readSync(descriptor, buffer, 0, buffer.length, start)
    return { text: buffer.toString('utf8', 0, read), whole: start === 0 }
  } catch {
    return null
  } finally {
    if (descriptor !== null) closeSync(descriptor)
  }
}

/**
 * agy names a background command `task-N`, or `<session>/task-N`, after the step that started it.
 * That step in the session database holds the ACP tool call ID. A subagent's task has its own session as scope.
 */
export function readAntigravityTaskCommand(profile: string, agentSessionId: string, taskId: string, retainedStorage?: string): string | null {
  const [, scope = agentSessionId, name, step] = TASK_ID.exec(taskId) ?? []
  if (!name || scope !== agentSessionId || !SESSION_ID.test(agentSessionId)) return null
  const storage = antigravityStorageRoot(profile, 'conversations', retainedStorage)
  const database = storage ? managedPath(storage, ['conversations', `${agentSessionId}.db`], 'file') : null
  if (!database) return null
  try {
    const source = new DatabaseSync(database.path, { readOnly: true })
    try {
      source.exec('PRAGMA busy_timeout = 100')
      const row = taskRowSchema.safeParse(source.prepare('SELECT metadata, task_details AS task FROM steps WHERE idx = ? AND length(metadata) <= ? AND length(task_details) <= ?')
        .get(Number(step), MAX_METADATA_BYTES, MAX_METADATA_BYTES))
      if (!row.success || protobufText(row.data.task, TASK_DETAILS_ID) !== `${agentSessionId}/${name}`) return null
      const toolCall = protobufFields(row.data.metadata).find(([field]) => field === STEP_TOOL_CALL)?.[1]
      return toolCall ? protobufText(toolCall, TOOL_CALL_ID) : null
    } finally {
      source.close()
    }
  } catch (error) {
    log.warn('antigravity_task_unreadable', { agentSessionId, taskId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

function protobufText(bytes: Uint8Array, wanted: number): string | null {
  const value = protobufFields(bytes).find(([field]) => field === wanted)?.[1]
  return value ? new TextDecoder().decode(value) : null
}

export async function removeAntigravityProbeSession(profile: string, agentSessionId: string, cwd: string): Promise<boolean> {
  if (!SESSION_ID.test(agentSessionId)) return false
  const workspaces = probeWorkspaces(profile, agentSessionId)
  const owner = pathKey(cwd)
  if (!workspaces?.length || workspaces.some((workspace) => pathKey(workspace) !== owner)) {
    log.warn('antigravity_probe_session_kept', { agentSessionId })
    return false
  }
  const appData = antigravityStorageRoot(profile, 'conversations')
  const own = (area: AntigravityStorageArea) => antigravityStorageRoot(profile, area) === appData
  if (!appData || !own('brain') || !own('annotations')) return false
  const base = join(appData, 'conversations', agentSessionId)
  await Promise.all([
    ...['.db', '.db-wal', '.db-shm', '.db-journal', '.meta'].map((suffix) => rm(`${base}${suffix}`, { force: true })),
    rm(join(appData, 'brain', agentSessionId), { recursive: true, force: true }),
    rm(join(appData, 'annotations', `${agentSessionId}.pbtxt`), { force: true }),
  ])
  return true
}

function probeWorkspaces(profile: string, agentSessionId: string): string[] | null {
  const storage = antigravityStorageRoot(profile, 'conversations')
  const database = storage ? managedPath(storage, ['conversations', `${agentSessionId}.db`], 'file') : null
  if (!database) return null
  try {
    const source = new DatabaseSync(database.path, { readOnly: true })
    try {
      source.exec('PRAGMA busy_timeout = 100')
      const rows = source.prepare('SELECT data FROM trajectory_metadata_blob WHERE length(data) <= ? LIMIT 2').all(MAX_METADATA_BYTES)
      const row = rows.length === 1 ? metadataRowSchema.safeParse(rows[0]) : null
      if (!row?.success) return null
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let sessionId: string | undefined
      const uris: string[] = []
      for (const [field, value] of protobufFields(row.data.data)) {
        if (field === TRAJECTORY_SESSION_ID) sessionId ??= decoder.decode(value).trim() || undefined
        else if (field === TRAJECTORY_WORKSPACE_URIS) uris.push(decoder.decode(value).trim())
        else if (field === TRAJECTORY_WORKSPACES) {
          for (const [nested, uri] of protobufFields(value)) if (nested === WORKSPACE_URI) uris.push(decoder.decode(uri).trim())
        }
      }
      if (sessionId !== undefined && sessionId !== agentSessionId) return null
      return uris.filter(Boolean).map((uri) => fileURLToPath(uri))
    } finally {
      source.close()
    }
  } catch {
    return null
  }
}

function protobufFields(bytes: Uint8Array): Array<[number, Uint8Array]> {
  const fields: Array<[number, Uint8Array]> = []
  let at = 0
  const varint = (): number => {
    let value = 0
    for (let shift = 0; at < bytes.length && shift < 50; shift += 7) {
      const byte = bytes[at++]!
      value += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return value
    }
    throw new Error('A protobuf varint ran past the message.')
  }
  while (at < bytes.length) {
    const key = varint()
    const wire = key & 7
    if (wire === 0) varint()
    else if (wire === 1) at += 8
    else if (wire === 5) at += 4
    else if (wire === 2) {
      const length = varint()
      if (at + length > bytes.length) throw new Error('A protobuf field ran past the message.')
      fields.push([Math.floor(key / 8), bytes.subarray(at, at + length)])
      at += length
    } else throw new Error(`A protobuf field has wire type ${wire}.`)
  }
  return fields
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function pathKey(path: string): string {
  let resolved = resolve(path)
  try { resolved = realpathSync(path) } catch { }
  return sep === '\\' ? resolved.toLowerCase() : resolved
}

function parseJsonAs<Schema extends z.ZodType>(schema: Schema, text: string | null): z.output<Schema> | undefined {
  if (!text) return undefined
  try {
    const parsed = schema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}
