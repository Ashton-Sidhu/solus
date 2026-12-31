import { lstat, readFile } from 'fs/promises'
import { join } from 'path'
import { formatPatch, OMIT_HEADERS, structuredPatch } from 'diff'
import { mediaTypeFor } from '@solus/contracts/media-types'
import { textEncodingOf } from '@solus/contracts/text-encoding'
import type { ChangedFileStat } from '@solus/contracts/types'
import { runAsync, runGitBytes } from './exec'

// Git compares UTF-16 files as binary: no lines and no counts. This module compares their text instead.
// Status reads counts often, so the limits keep a change with many binary files cheap.
const MAX_FILES = 32
const MAX_FILE_BYTES = 512 * 1024
const MAX_TOTAL_BYTES = 4 * 1024 * 1024
const MAX_COMPARE_MS = 50

/** Runs one comparison again with other output options. */
export type RunDiff = (format: string[]) => Promise<string>

interface BinaryChange {
  oldPath: string | null
  newPath: string | null
  oldId: string
  newId: string
}

type ComparedText = NonNullable<ReturnType<typeof structuredPatch>>

function decodeText(bytes: Uint8Array): { text: string; isUtf16: boolean } | null {
  const encoding = textEncodingOf(bytes)
  if (encoding === 'binary') return null
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : { text, isUtf16: encoding !== 'utf-8' }
  } catch {
    return null
  }
}

/** The text that `showUtf16Text` compares, so a client can expand the lines around a hunk. */
export function decodeDiffText(bytes: Buffer): string {
  const decoded = decodeText(bytes)
  return decoded?.isUtf16 ? decoded.text : bytes.toString('utf8')
}

function parseRawChanges(raw: string): BinaryChange[] {
  const changes: BinaryChange[] = []
  const fields = raw.split('\0')
  for (let index = 0; index + 1 < fields.length;) {
    const [oldMode, newMode, oldId, newId, status] = fields[index++].slice(1).split(' ')
    const oldPath = fields[index++]
    const newPath = /^[RC]/.test(status) ? fields[index++] : oldPath
    const isFile = [oldMode, newMode].every((mode) => mode === '000000' || mode.startsWith('100'))
    if (!isFile || !/^[AMDRC]/.test(status) || mediaTypeFor(newPath)) continue
    changes.push({ oldPath: status === 'A' ? null : oldPath, newPath: status === 'D' ? null : newPath, oldId, newId })
  }
  return changes
}

const QUOTED_CHARACTERS = new Map([
  ['"', '\\"'], ['\\', '\\\\'], ['\x07', '\\a'], ['\b', '\\b'], ['\t', '\\t'], ['\n', '\\n'], ['\v', '\\v'], ['\f', '\\f'], ['\r', '\\r'],
])

/** Writes a path as Git does with `core.quotepath=false`. */
function quotePath(path: string): string {
  // eslint-disable-next-line no-control-regex
  const quoted = path.replace(/["\\\x00-\x1f\x7f]/g, (character) =>
    QUOTED_CHARACTERS.get(character) ?? `\\${character.charCodeAt(0).toString(8).padStart(3, '0')}`)
  return quoted === path ? path : `"${quoted}"`
}

function sideName(prefix: string, path: string | null): string {
  return path === null ? '/dev/null' : quotePath(`${prefix}${path}`)
}

function binaryLine(change: BinaryChange): string {
  return `Binary files ${sideName('a/', change.oldPath)} and ${sideName('b/', change.newPath)} differ`
}

/** Reads stored objects. An object over the size limits is null, and an id that Git did not store is absent. */
async function readBlobs(ids: string[], cwd: string): Promise<Map<string, Buffer | null>> {
  const blobs = new Map<string, Buffer | null>()
  if (!ids.length) return blobs
  const sizes = await runAsync('git', ['cat-file', '--batch-check'], cwd, { input: `${ids.join('\n')}\n` })
  let total = 0
  const wanted = sizes.split('\n').flatMap((line) => {
    const [id, type, size] = line.split(' ')
    if (type !== 'blob') return []
    if (Number(size) > MAX_FILE_BYTES || total + Number(size) > MAX_TOTAL_BYTES) {
      blobs.set(id, null)
      return []
    }
    total += Number(size)
    return [id]
  })
  if (!wanted.length) return blobs
  const out = await runGitBytes(['cat-file', '--batch'], cwd, { input: `${wanted.join('\n')}\n` })
  for (let offset = 0; offset < out.length;) {
    const headerEnd = out.indexOf(10, offset)
    const [id, , size] = out.toString('utf8', offset, headerEnd).split(' ')
    const start = headerEnd + 1
    blobs.set(id, out.subarray(start, start + Number(size)))
    offset = start + Number(size) + 1
  }
  return blobs
}

async function readCheckoutFile(path: string): Promise<Buffer | null> {
  try {
    const file = await lstat(path)
    return file.isFile() && file.size <= MAX_FILE_BYTES ? await readFile(path) : null
  } catch {
    return null
  }
}

function compareText(before: Buffer | null, after: Buffer | null): ComparedText | null {
  if (!before || !after) return null
  const oldText = decodeText(before)
  const newText = decodeText(after)
  if (!oldText || !newText || !(oldText.isUtf16 || newText.isUtf16)) return null
  const patch = structuredPatch('', '', oldText.text, newText.text, undefined, undefined, { context: 3, timeout: MAX_COMPARE_MS })
  return patch?.hunks.length ? patch : null
}

async function compareChanges(
  run: RunDiff,
  cwd: string,
  isBinary: (change: BinaryChange) => boolean,
): Promise<{ change: BinaryChange; compared: ComparedText }[]> {
  const changes = parseRawChanges(await run(['--raw', '-z', '--no-abbrev'])).filter(isBinary).slice(0, MAX_FILES)
  const blobs = await readBlobs([...new Set(changes.flatMap(({ oldId, newId }) => [oldId, newId]))], cwd)
  // A changed checkout file has an id of zeros, or its hash when Git looked for renames. Neither is stored.
  // Git names files from the top of the checkout, and `cwd` can be a folder inside it.
  const checkout = changes.some(({ newPath, newId }) => newPath !== null && !blobs.has(newId))
    ? await runAsync('git', ['rev-parse', '--show-toplevel'], cwd)
    : cwd
  const results: { change: BinaryChange; compared: ComparedText }[] = []
  for (const change of changes) {
    const { oldPath, newPath, oldId, newId } = change
    const before = oldPath === null ? Buffer.alloc(0) : blobs.get(oldId) ?? null
    if (!before) continue
    const after = newPath === null ? Buffer.alloc(0)
      : blobs.has(newId) ? blobs.get(newId) ?? null
        : await readCheckoutFile(join(checkout, newPath))
    const compared = compareText(before, after)
    if (compared) results.push({ change, compared })
  }
  return results
}

const BINARY_LINE = /^Binary files .+ differ$/gm

/** Replaces Git's "Binary files differ" line with the changed lines, for files that hold UTF-16 text. */
export async function showUtf16Text(patch: string, run: RunDiff, cwd: string): Promise<string> {
  const binaryLines = new Set(patch.match(BINARY_LINE))
  if (!binaryLines.size) return patch
  const texts = new Map((await compareChanges(run, cwd, (change) => binaryLines.has(binaryLine(change)))).map(({ change, compared }) => {
    // Git ends a file header with a tab when the name has a space.
    const header = (mark: string, name: string) => `${mark} ${name}${name.includes(' ') ? '\t' : ''}`
    return [binaryLine(change), [
      header('---', sideName('a/', change.oldPath)),
      header('+++', sideName('b/', change.newPath)),
      formatPatch(compared, OMIT_HEADERS).replace(/\n$/, ''),
    ].join('\n')]
  }))
  return patch.replace(BINARY_LINE, (line) => texts.get(line) ?? line)
}

/** Adds the line counts that `--numstat` leaves out for files that hold UTF-16 text. */
export async function countUtf16Lines(files: ChangedFileStat[], numstat: string, run: RunDiff, cwd: string): Promise<ChangedFileStat[]> {
  const rows = numstat.split('\n').filter((line) => line.includes('\t'))
  const uncounted = new Map(files.filter((file, index) => rows[index].startsWith('-\t-\t') && !mediaTypeFor(file.path)).map((file) => [file.path, file]))
  if (!uncounted.size) return files
  const pathOf = (change: BinaryChange) => quotePath(change.newPath ?? change.oldPath ?? '')
  for (const { change, compared } of await compareChanges(run, cwd, (change) => uncounted.has(pathOf(change)))) {
    const file = uncounted.get(pathOf(change))!
    for (const line of compared.hunks.flatMap((hunk) => hunk.lines)) {
      if (line.startsWith('+')) file.additions++
      else if (line.startsWith('-')) file.deletions++
    }
  }
  return files
}
