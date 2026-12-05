import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, closeSync, constants, mkdirSync, openSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { launchedProcess, type ProcessUser } from '../../cli-env'

export type MemberFileChange =
  | { kind: 'write'; path: string; content: string | Buffer; mode: number }
  | { kind: 'append'; path: string; content: string; mode: number }
  | { kind: 'remove'; path: string; recursive?: boolean }
  | { kind: 'removeEmptyFolder'; path: string }
  | { kind: 'folder'; path: string; mode: number }

const MEMBER_FOLDER_MODE = 0o750
const GROUP_READ = 0o040

export function applyMemberFiles(user: ProcessUser | null, changes: MemberFileChange[]): void {
  if (changes.length === 0) return
  if (!user) {
    applyHere(changes)
    return
  }
  const input = JSON.stringify(changes.map((change) => change.kind === 'write'
    ? { ...change, content: Buffer.from(change.content).toString('base64') }
    : change))
  const run = launchedProcess({ env: { ELECTRON_RUN_AS_NODE: '1' }, user }, process.execPath, ['-e', APPLY_SCRIPT])
  const result = spawnSync(run.file, run.args, {
    input,
    env: run.env,
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 10_000,
  })
  if (result.status !== 0) {
    const detail = result.error?.message ?? result.stderr?.toString().trim().split('\n').pop() ?? `exit ${result.status}`
    throw new Error(`Could not write your files on this host: ${detail}`)
  }
}

function applyHere(changes: MemberFileChange[]): void {
  for (const change of changes) {
    if (change.kind === 'write') {
      if (sameContent(change.path, change.content)) {
        chmodSync(change.path, change.mode)
        continue
      }
      mkdirSync(dirname(change.path), { recursive: true, mode: 0o700 })
      writeFileSync(change.path, change.content, { mode: change.mode })
      chmodSync(change.path, change.mode)
    } else if (change.kind === 'append') {
      mkdirSync(dirname(change.path), { recursive: true, mode: 0o700 })
      const file = openSync(change.path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK, change.mode)
      try { appendFileSync(file, change.content) } finally { closeSync(file) }
    } else if (change.kind === 'remove') {
      rmSync(change.path, { force: true, recursive: change.recursive ?? false })
    } else if (change.kind === 'folder') {
      mkdirSync(change.path, { recursive: true, mode: change.mode })
    } else {
      try { rmdirSync(change.path) } catch {  }
    }
  }
}

function sameContent(path: string, content: string | Buffer): boolean {
  try {
    return readFileSync(path).equals(Buffer.from(content))
  } catch {
    return false
  }
}

const APPLY_SCRIPT = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const changes = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const change of changes) {
  if (change.kind === 'write') {
    const content = Buffer.from(change.content, 'base64');
    let same = false;
    try { same = fs.readFileSync(change.path).equals(content); } catch {}
    const mode = change.mode | ${GROUP_READ};
    if (!same) {
      fs.mkdirSync(path.dirname(change.path), { recursive: true, mode: ${MEMBER_FOLDER_MODE} });
      fs.writeFileSync(change.path, content, { mode });
    }
    fs.chmodSync(change.path, mode);
  } else if (change.kind === 'append') {
    fs.mkdirSync(path.dirname(change.path), { recursive: true, mode: ${MEMBER_FOLDER_MODE} });
    const flags = fs.constants;
    const file = fs.openSync(change.path, flags.O_WRONLY | flags.O_CREAT | flags.O_APPEND | flags.O_NOFOLLOW | flags.O_NONBLOCK, change.mode | ${GROUP_READ});
    try { fs.appendFileSync(file, change.content); } finally { fs.closeSync(file); }
  } else if (change.kind === 'remove') {
    fs.rmSync(change.path, { force: true, recursive: !!change.recursive });
  } else if (change.kind === 'folder') {
    fs.mkdirSync(change.path, { recursive: true, mode: change.mode });
    fs.chmodSync(change.path, change.mode);
  } else {
    try { fs.rmdirSync(change.path); } catch {}
  }
}
`
