import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { AcpRequestError } from './acp-connection'

const CLIENT_FILE_MAX_BYTES = 8 * 1024 * 1024

const READ_METHOD = 'fs/read_text_file'
const INVALID_PARAMS = -32602
const NOT_FOUND = -32002
const READ_CHUNK = 64 * 1024

export interface ClientFileAccess {
  cwd: string
  roots: readonly string[]
  files: readonly string[]
  isGranted(path: string): boolean
}

export interface ClientFileRequest {
  path: string
  line?: number | null
  limit?: number | null
}

export function isInsideRoot(root: string, path: string): boolean {
  const child = relative(root, path)
  return child === '' || (child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child))
}

function outside(requestPath: string): AcpRequestError {
  return new AcpRequestError(READ_METHOD, INVALID_PARAMS, `The file ${requestPath} is outside the session folders.`)
}

export async function canonicalPath(path: string): Promise<string | null> {
  const missing: string[] = []
  let candidate = path
  while (true) {
    const real = await realpath(candidate).catch(() => null)
    if (real) return join(real, ...missing)
    const exists = await lstat(candidate).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT')
    const parent = dirname(candidate)
    if (exists || parent === candidate) return null
    missing.unshift(basename(candidate))
    candidate = parent
  }
}

async function resolveClientRead(requestPath: string, access: ClientFileAccess): Promise<string> {
  const target = await canonicalPath(resolve(access.cwd, requestPath))
  if (!target) throw outside(requestPath)
  const roots = await Promise.all(access.roots.map(async (root) => await canonicalPath(resolve(root)) ?? resolve(root)))
  if (roots.some((root) => isInsideRoot(root, target))) return target
  const files = await Promise.all(access.files.map((file) => canonicalPath(resolve(file))))
  if (files.includes(target)) return target
  if (access.isGranted(target)) return target
  throw outside(requestPath)
}

export async function readClientTextFile(request: ClientFileRequest, access: ClientFileAccess): Promise<string> {
  const requestPath = request.path
  const path = await resolveClientRead(requestPath, access)
  const unreadable = new AcpRequestError(READ_METHOD, INVALID_PARAMS, `The file ${requestPath} is not a UTF-8 text file of at most ${CLIENT_FILE_MAX_BYTES} bytes.`)
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => {
    throw new AcpRequestError(READ_METHOD, NOT_FOUND, `The file ${requestPath} was not found.`)
  })
  const chunks: Buffer[] = []
  let length = 0
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > CLIENT_FILE_MAX_BYTES) throw unreadable
    while (length <= CLIENT_FILE_MAX_BYTES) {
      const chunk = Buffer.alloc(READ_CHUNK)
      const { bytesRead } = await handle.read(chunk, 0, READ_CHUNK, length)
      if (bytesRead === 0) break
      chunks.push(chunk.subarray(0, bytesRead))
      length += bytesRead
    }
  } finally {
    await handle.close()
  }
  if (length > CLIENT_FILE_MAX_BYTES) throw unreadable
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length))
  } catch {
    throw unreadable
  }
  if (text.includes('\0')) throw unreadable
  if (!request.line && !request.limit) return text
  const lines = text.split('\n')
  const start = Math.max(0, (request.line ?? 1) - 1)
  return lines.slice(start, request.limit ? start + request.limit : undefined).join('\n')
}
