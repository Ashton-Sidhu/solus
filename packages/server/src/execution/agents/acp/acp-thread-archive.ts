import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ThreadFile } from '../../../sync/sessions/session-archive-writer'
import { createLogger } from '../../../logger'
import type { KeptHistory } from '../kept-history'
import { importThreadFiles, type ThreadImportRequest, type ThreadImportResult } from '../thread-import'
import type { AcpAgent } from './acp-agent'
import type { AcpThreadPlaces } from './acp-thread-places'

const log = createLogger('AcpBackend', 'acp-thread-archive.ts')

const NATIVE_PREFIX = 'agent/'

export class AcpThreadArchive {
  constructor(
    private readonly agent: AcpAgent,
    private readonly history: KeptHistory,
    private readonly places: AcpThreadPlaces,
    private readonly historyDirectory: string,
  ) {}

  async threadFiles(threadId: string): Promise<ThreadFile[]> {
    const path = this.history.file(threadId)
    const files: ThreadFile[] = existsSync(path) ? [{ key: 'history', relativePath: this.history.fileName(threadId), path }] : []
    const last = this.places.last(threadId)
    if (!last || !this.agent.exportSession) return files
    const outDir = join(this.historyDirectory, `.${this.agent.id}-exports`, threadId)
    const exported = await this.agent.exportSession(last.place, last.agentSessionId, outDir).catch((error) => {
      log.warn('acp_session_export_failed', { provider: this.agent.id, threadId, error: error instanceof Error ? error.message : String(error) })
      return []
    })
    for (const file of exported) {
      const key = `native-${createHash('sha256').update(file.relativePath).digest('hex').slice(0, 16)}`
      files.push({ key, relativePath: `${NATIVE_PREFIX}${file.relativePath}`, path: file.path, whole: true })
    }
    return files
  }

  async importThread(request: ThreadImportRequest): Promise<ThreadImportResult> {
    mkdirSync(this.historyDirectory, { recursive: true })
    const native = request.files.filter((file) => file.relativePath.startsWith(NATIVE_PREFIX))
    const history = request.files.filter((file) => !file.relativePath.startsWith(NATIVE_PREFIX))
    const result = await importThreadFiles(this.historyDirectory, history, request.signal, request.replaceConflicts)
    if (!native.length || !this.agent.placeOf) return result
    const place = this.agent.placeOf(request.seat)
    const files = native.map((file) => ({ ...file, relativePath: file.relativePath.slice(NATIVE_PREFIX.length), whole: true }))
    mkdirSync(place, { recursive: true })
    const nativeResult = await importThreadFiles(place, files, request.signal, true)
    const agentSessionId = files.map((file) => this.agent.sessionOfFile?.(file.relativePath) ?? null).find(Boolean)
    if (agentSessionId) this.places.record(request.threadId, place, agentSessionId)
    log.info('acp_session_imported', { provider: this.agent.id, threadId: request.threadId, files: files.length, agentSessionId: agentSessionId ?? null })
    return { files: [...result.files, ...nativeResult.files.map((file) => ({ ...file, relativePath: `${NATIVE_PREFIX}${file.relativePath}` }))], bytesWritten: result.bytesWritten + nativeResult.bytesWritten }
  }
}
