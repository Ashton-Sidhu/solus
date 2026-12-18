import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, open, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative } from 'node:path'
import { z } from 'zod'
import { launchedProcess, type ProcessUser } from '../../cli-env'

export interface MemberReadRequest {
  path: string
  within: string | null
  maxBytes: number
  bytes: boolean
}

export type MemberRead =
  | { kind: 'file'; path: string; size: number; bytes?: Buffer }
  | { kind: 'missing' }
  | { kind: 'not-file' }
  | { kind: 'too-large'; size: number }
  | { kind: 'outside' }
  | { kind: 'denied' }

export interface MemberFolderRequest {
  path: string
  write: boolean
}

const memberFolderSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('folder'), path: z.string() }),
  z.object({ kind: z.literal('missing') }),
  z.object({ kind: z.literal('denied') }),
])

export type MemberFolder = z.infer<typeof memberFolderSchema>

const readAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), path: z.string(), size: z.number(), bytes: z.string().optional() }),
  z.object({ kind: z.literal('missing') }),
  z.object({ kind: z.literal('not-file') }),
  z.object({ kind: z.literal('too-large'), size: z.number() }),
  z.object({ kind: z.literal('outside') }),
  z.object({ kind: z.literal('denied') }),
])

const READ_TIMEOUT_MS = 30_000

export async function readMemberFile(user: ProcessUser | null, request: MemberReadRequest): Promise<MemberRead> {
  if (!user) return readHere(request)
  const answer = await runAsMember(user, READ_SCRIPT, request, request.maxBytes, readAnswerSchema)
  if (answer.kind !== 'file') return answer
  const { bytes, ...file } = answer
  return bytes === undefined ? file : { ...file, bytes: Buffer.from(bytes, 'base64') }
}

export async function checkMemberFolder(user: ProcessUser | null, request: MemberFolderRequest): Promise<MemberFolder> {
  if (!user) return folderHere(request)
  return runAsMember(user, FOLDER_SCRIPT, request, 0, memberFolderSchema)
}

function isWithin(root: string, path: string): boolean {
  const child = relative(root, path)
  return child === '' || (child !== '..' && !child.startsWith('../') && !isAbsolute(child))
}

async function readHere(request: MemberReadRequest): Promise<MemberRead> {
  let path: string
  try {
    path = await realpath(request.path)
  } catch {
    return { kind: 'missing' }
  }
  if (request.within !== null && !isWithin(await realpath(request.within).catch(() => request.within!), path)) return { kind: 'outside' }
  const info = await stat(path).catch(() => null)
  if (!info) return { kind: 'denied' }
  if (!info.isFile()) return { kind: 'not-file' }
  if (info.size > request.maxBytes) return { kind: 'too-large', size: info.size }
  let file
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return { kind: 'denied' }
  }
  try {
    return request.bytes ? { kind: 'file', path, size: info.size, bytes: await file.readFile() } : { kind: 'file', path, size: info.size }
  } finally {
    await file.close()
  }
}

async function folderHere(request: MemberFolderRequest): Promise<MemberFolder> {
  let existing = request.path
  let created = false
  for (;;) {
    try {
      existing = await realpath(existing)
      break
    } catch {
      if (!request.write || dirname(existing) === existing) return { kind: 'missing' }
      existing = dirname(existing)
      created = true
    }
  }
  try {
    await access(existing, request.write ? constants.W_OK | constants.X_OK : constants.R_OK | constants.X_OK)
  } catch {
    return { kind: 'denied' }
  }
  return { kind: 'folder', path: created ? request.path : existing }
}

function runAsMember<T>(user: ProcessUser, script: string, input: MemberReadRequest | MemberFolderRequest, maxBytes: number, answerSchema: z.ZodType<T>): Promise<T> {
  const run = launchedProcess({ env: { ELECTRON_RUN_AS_NODE: '1' }, user }, process.execPath, ['-e', script])
  return new Promise((resolve, reject) => {
    const child = spawn(run.file, run.args, { env: run.env, stdio: ['pipe', 'pipe', 'pipe'], timeout: READ_TIMEOUT_MS })
    const limit = Math.ceil(maxBytes * 4 / 3) + 4096
    const chunks: Buffer[] = []
    let length = 0
    let errorText = ''
    child.stdout.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length > limit) child.kill('SIGKILL')
      else chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => { errorText = (errorText + chunk.toString()).slice(-2000) })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0 || length > limit) {
        reject(new Error(`Could not read the file as you on this host: ${errorText.trim().split('\n').pop() || `exit ${code}`}`))
        return
      }
      try {
        resolve(answerSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))))
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    child.stdin.end(JSON.stringify(input))
  })
}

const READ_SCRIPT = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
const answer = (value) => process.stdout.write(JSON.stringify(value));
const within = (root, target) => { const child = path.relative(root, target); return child === '' || (child !== '..' && !child.startsWith('../') && !path.isAbsolute(child)); };
(() => {
  let real;
  try { real = fs.realpathSync(request.path); } catch { return answer({ kind: 'missing' }); }
  if (request.within !== null) {
    let root = request.within;
    try { root = fs.realpathSync(root); } catch {}
    if (!within(root, real)) return answer({ kind: 'outside' });
  }
  let info;
  try { info = fs.statSync(real); } catch { return answer({ kind: 'denied' }); }
  if (!info.isFile()) return answer({ kind: 'not-file' });
  if (info.size > request.maxBytes) return answer({ kind: 'too-large', size: info.size });
  let file;
  try { file = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { return answer({ kind: 'denied' }); }
  try {
    answer(request.bytes ? { kind: 'file', path: real, size: info.size, bytes: fs.readFileSync(file).toString('base64') } : { kind: 'file', path: real, size: info.size });
  } finally { fs.closeSync(file); }
})();
`

const FOLDER_SCRIPT = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
const answer = (value) => process.stdout.write(JSON.stringify(value));
(() => {
  let existing = request.path;
  let created = false;
  for (;;) {
    try { existing = fs.realpathSync(existing); break; } catch {
      if (!request.write || path.dirname(existing) === existing) return answer({ kind: 'missing' });
      existing = path.dirname(existing);
      created = true;
    }
  }
  try { fs.accessSync(existing, request.write ? fs.constants.W_OK | fs.constants.X_OK : fs.constants.R_OK | fs.constants.X_OK); } catch { return answer({ kind: 'denied' }); }
  answer({ kind: 'folder', path: created ? request.path : existing });
})();
`
