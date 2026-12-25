import { extname, isAbsolute, join } from 'node:path'
import { currentIdentity } from '../../../connection-credentials/acting-scope'
import { resolveHomePath } from '../../../platform/paths'
import { readMemberFile, type MemberRead } from '../../seats/member-reads'
import { isServiceTurnNow } from '../../service-runs/service-turns'

const MAX_WORK_FILE_BYTES = 8 * 1024 * 1024

export type WorkFileInput = 'html_path' | 'markdown_path' | 'bundle_path'

const EXTENSIONS = {
  html_path: ['.html'],
  markdown_path: ['.md', '.markdown'],
  bundle_path: ['.json'],
} satisfies { [input in WorkFileInput]: string[] }

export interface TurnFileContext {
  cwd?: string
  sessionId?: string
}

export async function readTurnFile(path: string, maxBytes: number, context: TurnFileContext | undefined): Promise<MemberRead> {
  const serviceTurn = context?.sessionId ? isServiceTurnNow(context.sessionId) : false
  if (serviceTurn && !context?.cwd) return { kind: 'outside' }
  const within = serviceTurn ? resolveHomePath(context!.cwd!) : null
  return readMemberFile(currentIdentity('a file read for an agent').processUser(), { path, within, maxBytes, bytes: true })
}

export function turnImages(context: TurnFileContext | undefined): (path: string) => Promise<Blob | null> {
  return async (path) => {
    const read = await readTurnFile(path, MAX_WORK_FILE_BYTES, context)
    return read.kind === 'file' && read.bytes ? new Blob([new Uint8Array(read.bytes)]) : null
  }
}

export async function readWorkFile(input: WorkFileInput, filePath: string, context: { cwd?: string; sessionId?: string } | undefined): Promise<{ body: string } | { error: string }> {
  const path = filePath.startsWith('~/') || isAbsolute(filePath)
    ? resolveHomePath(filePath)
    : join(resolveHomePath(context?.cwd ?? '~'), filePath)
  const extensions: string[] = EXTENSIONS[input]
  if (!extensions.includes(extname(path).toLowerCase())) return { error: `${input} must name a ${extensions.join(' or ')} file: ${path}` }
  const read = await readTurnFile(path, MAX_WORK_FILE_BYTES, context)
  if (read.kind === 'missing') return { error: `${input} not found: ${path}` }
  if (read.kind === 'not-file') return { error: `${input} is not a file: ${path}` }
  if (read.kind === 'too-large') return { error: `${input} is ${read.size} bytes; a work can be at most 8 MiB.` }
  if (read.kind === 'outside') return { error: `${input} must be inside the working folder of this service run: ${path}` }
  if (read.kind === 'denied' || !read.bytes) return { error: `${input} cannot be read as you: ${path}` }
  const body = read.bytes.toString('utf8')
  if (!body.trim()) return { error: `${input} is empty: ${path}` }
  return { body: body }
}
