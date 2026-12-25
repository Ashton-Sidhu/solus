import { realpathSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  KEPT_FOLDER_BRANCH,
  KEPT_FOLDER_IGNORE,
  KEPT_FOLDER_REMOTE,
  keptFolderAddressOfRemote,
  keptFolderRemoteUrl,
  type KeptFolderAccess,
  type KeptFolderAddress,
} from '@solus/contracts/kept-folders'
import { checkoutRootOf } from './checkout-root'
import { runAsync } from './exec'
import { forgetRepoRoots, forgetRepositoryKey } from './git-helpers'

export type KeptFolderAccessOf = (access: 'read' | 'write') => Promise<KeptFolderAccess>

export type KeptFolderSyncResult =
  | { state: 'saved' | 'unchanged' | 'updated' }
  | { state: 'conflict'; files: string[] }

const REMOTE_REF = `refs/remotes/${KEPT_FOLDER_REMOTE}/${KEPT_FOLDER_BRANCH}`
const TOKEN_HELPER = `!f() { test "$1" = get && printf 'username=x\\npassword=%s\\n' "$SOLUS_GIT_TOKEN"; }; f`
const SOLUS_IDENTITY = ['-c', 'user.name=Solus', '-c', 'user.email=noreply@solus.sh']
const NETWORK_TIMEOUT_MS = 5 * 60_000

function git(path: string, args: string[], env?: NodeJS.ProcessEnv, timeout?: number): Promise<string> {
  return runAsync('git', args, path, { env, timeout })
}

function remoteArgs(access: KeptFolderAccess) {
  if (new URL(access.remote).protocol === 'file:') return { args: ['-c', 'protocol.file.allow=always'], env: { GIT_TERMINAL_PROMPT: '0' } }
  return {
    args: ['-c', 'credential.helper=', '-c', `credential.helper=${TOKEN_HELPER}`],
    env: { GIT_TERMINAL_PROMPT: '0', SOLUS_GIT_TOKEN: access.token.split('?expires=')[0] },
  }
}

export async function keptFolderAddressAt(path: string): Promise<KeptFolderAddress | null> {
  const url = await git(path, ['remote', 'get-url', KEPT_FOLDER_REMOTE]).catch(() => null)
  return url ? keptFolderAddressOfRemote(url) : null
}

/** Every command here acts on the whole repository, so a folder inside another repository needs its own. */
export async function ensureOwnRepository(path: string): Promise<void> {
  const root = checkoutRootOf(path)
  if (root === realpathSync.native(path)) return
  if (root && await git(path, ['ls-files', '--', '.'])) {
    throw new Error(`This folder is part of the Git repository at ${root}. Add that folder to the project instead.`)
  }
  await git(path, ['init', '--quiet', '-b', KEPT_FOLDER_BRANCH])
  forgetRepoRoots()
}

async function hasCommit(path: string): Promise<boolean> {
  return git(path, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false)
}

async function currentBranch(path: string): Promise<string | null> {
  return git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => null)
}

export async function writeKeptFolderExcludes(path: string): Promise<void> {
  const file = await git(path, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])
  const held = await readFile(file, 'utf8').catch(() => '')
  const lines = new Set(held.split('\n').map((line) => line.trim()))
  const missing = KEPT_FOLDER_IGNORE.filter((pattern) => !lines.has(pattern))
  if (missing.length === 0) return
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${held && !held.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`)
}

async function commitAll(path: string, message: string): Promise<boolean> {
  await git(path, ['add', '--all'])
  const isClean = await git(path, ['diff', '--cached', '--quiet']).then(() => true, () => false)
  if (isClean && await hasCommit(path)) return false
  const identity = await git(path, ['config', 'user.email']).then((email) => (email ? [] : SOLUS_IDENTITY), () => SOLUS_IDENTITY)
  await git(path, [...identity, 'commit', '--quiet', '--allow-empty', '--no-verify', '-m', message])
  return true
}

async function fetchKept(path: string, access: KeptFolderAccess, branch: string): Promise<string | null> {
  const { args, env } = remoteArgs(access)
  const target = branch === KEPT_FOLDER_BRANCH ? REMOTE_REF : `refs/remotes/${KEPT_FOLDER_REMOTE}/${branch}`
  const listed = await git(path, [...args, 'ls-remote', access.remote, `refs/heads/${branch}`], env, NETWORK_TIMEOUT_MS)
  if (!listed.trim()) return null
  await git(path, [...args, 'fetch', '--quiet', '--no-tags', access.remote, `+refs/heads/${branch}:${target}`], env, NETWORK_TIMEOUT_MS)
  return target
}

async function pushKept(path: string, access: KeptFolderAccess, branch: string): Promise<void> {
  const { args, env } = remoteArgs(access)
  await git(path, [...args, 'push', '--quiet', '--no-verify', access.remote, `HEAD:refs/heads/${branch}`], env, NETWORK_TIMEOUT_MS)
}

async function mergeFrom(path: string, ref: string): Promise<KeptFolderSyncResult> {
  if (await git(path, ['merge-base', '--is-ancestor', ref, 'HEAD']).then(() => true, () => false)) return { state: 'unchanged' }
  const identity = await git(path, ['config', 'user.email']).then((email) => (email ? [] : SOLUS_IDENTITY), () => SOLUS_IDENTITY)
  try {
    await git(path, [...identity, 'merge', '--no-edit', '--no-verify', '--allow-unrelated-histories', ref])
    return { state: 'updated' }
  } catch {
    const files = (await git(path, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean)
    await git(path, ['merge', '--abort']).catch(() => '')
    return { state: 'conflict', files }
  }
}

export async function keepFolder(path: string, address: KeptFolderAddress, accessOf: KeptFolderAccessOf): Promise<void> {
  await ensureOwnRepository(path)
  await writeKeptFolderExcludes(path)
  await commitAll(path, 'Keep in Solus')
  const held = await git(path, ['remote', 'get-url', KEPT_FOLDER_REMOTE]).catch(() => null)
  if (held) await git(path, ['remote', 'set-url', KEPT_FOLDER_REMOTE, keptFolderRemoteUrl(address)])
  else await git(path, ['remote', 'add', KEPT_FOLDER_REMOTE, keptFolderRemoteUrl(address)])
  forgetRepositoryKey(path)
  await pushKept(path, await accessOf('write'), KEPT_FOLDER_BRANCH)
}

export async function cloneKeptFolder(path: string, address: KeptFolderAddress, accessOf: KeptFolderAccessOf): Promise<void> {
  await mkdir(path, { recursive: true })
  await ensureOwnRepository(path)
  await writeKeptFolderExcludes(path)
  if (!await git(path, ['remote', 'get-url', KEPT_FOLDER_REMOTE]).catch(() => null)) {
    await git(path, ['remote', 'add', KEPT_FOLDER_REMOTE, keptFolderRemoteUrl(address)])
  }
  forgetRepositoryKey(path)
  const ref = await fetchKept(path, await accessOf('read'), KEPT_FOLDER_BRANCH)
  if (ref && !await hasCommit(path)) await git(path, ['checkout', '--quiet', '-B', KEPT_FOLDER_BRANCH, ref])
}

export async function loadKeptFolder(path: string, accessOf: KeptFolderAccessOf): Promise<KeptFolderSyncResult> {
  if (await currentBranch(path) !== KEPT_FOLDER_BRANCH) return { state: 'unchanged' }
  await commitAll(path, 'Save from Solus')
  const ref = await fetchKept(path, await accessOf('read'), KEPT_FOLDER_BRANCH)
  return ref ? mergeFrom(path, ref) : { state: 'unchanged' }
}

export async function saveKeptFolder(path: string, accessOf: KeptFolderAccessOf): Promise<KeptFolderSyncResult> {
  const branch = await currentBranch(path)
  if (!branch) return { state: 'unchanged' }
  const isCommitted = await commitAll(path, 'Save from Solus')
  const access = await accessOf('write')
  if (branch !== KEPT_FOLDER_BRANCH) {
    await pushKept(path, access, branch)
    return { state: isCommitted ? 'saved' : 'unchanged' }
  }
  const ref = await fetchKept(path, access, KEPT_FOLDER_BRANCH)
  const merged = ref ? await mergeFrom(path, ref) : { state: 'unchanged' as const }
  if (merged.state === 'conflict') return merged
  const isSame = ref ? (await git(path, ['rev-parse', 'HEAD'])) === (await git(path, ['rev-parse', ref])) : false
  if (isSame) return { state: isCommitted ? 'saved' : 'unchanged' }
  await pushKept(path, access, KEPT_FOLDER_BRANCH)
  return { state: 'saved' }
}

export async function forgetKeptFolderRemote(path: string): Promise<void> {
  await git(path, ['remote', 'remove', KEPT_FOLDER_REMOTE]).catch(() => '')
  forgetRepositoryKey(path)
}

export async function prepareFolderForPublish(path: string): Promise<void> {
  await ensureOwnRepository(path)
  await writeKeptFolderExcludes(path)
  if (!await hasCommit(path)) await commitAll(path, 'First commit')
}
