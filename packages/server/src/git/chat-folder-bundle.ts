import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runAsync } from './exec'
import { CODE_BUNDLE_MAX_BYTES } from './session-code-bundle'

export const CHAT_FOLDER_REF = 'refs/solus/folder'

const LEFT_OUT = ['node_modules/', '.env', '.env.*']
const KEPT_MODES = new Set(['100644', '100755'])
const BUNDLE_TIMEOUT_MS = 10 * 60_000
const COMMIT_ENV: NodeJS.ProcessEnv = {
  GIT_AUTHOR_NAME: 'Solus', GIT_AUTHOR_EMAIL: 'folder@solus.local', GIT_AUTHOR_DATE: '@1000000000 +0000',
  GIT_COMMITTER_NAME: 'Solus', GIT_COMMITTER_EMAIL: 'folder@solus.local', GIT_COMMITTER_DATE: '@1000000000 +0000',
}

export type ChatFolderBundle =
  | { kind: 'written'; tree: string; commit: string; bytes: number }
  | { kind: 'too-large'; tree: string; bytes: number }
  | { kind: 'empty' }

type FolderGit = (args: string[], opts?: { env?: NodeJS.ProcessEnv; input?: string; raw?: boolean }) => Promise<string>

function folderGit(gitDir: string, workTree: string, scratch: string): FolderGit {
  return (args, opts = {}) => runAsync('git', ['--git-dir', gitDir, '--work-tree', workTree, '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...args],
    scratch, { ...opts, timeout: BUNDLE_TIMEOUT_MS })
}

async function bareRepository(scratch: string): Promise<string> {
  await mkdir(scratch, { recursive: true })
  const gitDir = join(scratch, 'folder.git')
  await runAsync('git', ['init', '--bare', '--quiet', gitDir], scratch)
  return gitDir
}

export async function writeChatFolderBundle(folder: string, scratch: string, outFile: string): Promise<ChatFolderBundle> {
  const gitDir = await bareRepository(scratch)
  await writeFile(join(gitDir, 'info', 'exclude'), `${LEFT_OUT.join('\n')}\n`)
  const git = folderGit(gitDir, folder, scratch)
  await git(['add', '--all'])
  const staged = (await git(['ls-files', '--stage', '-z'], { raw: true })).split('\0').filter(Boolean)
  const leftOut = staged.filter((line) => !KEPT_MODES.has(line.slice(0, 6))).map((line) => line.slice(line.indexOf('\t') + 1))
  if (leftOut.length) await git(['update-index', '--force-remove', '-z', '--stdin'], { input: `${leftOut.join('\0')}\0` })
  if (staged.length === leftOut.length) return { kind: 'empty' }
  const tree = await git(['write-tree'])
  const commit = await git(['commit-tree', tree, '-m', 'Solus session folder'], { env: COMMIT_ENV })
  await git(['update-ref', CHAT_FOLDER_REF, commit])
  await git(['bundle', 'create', outFile, CHAT_FOLDER_REF])
  const { size } = await stat(outFile)
  if (size <= CODE_BUNDLE_MAX_BYTES) return { kind: 'written', tree, commit, bytes: size }
  await rm(outFile, { force: true })
  return { kind: 'too-large', tree, bytes: size }
}

export async function restoreChatFolder(bundleFile: string, folder: string, scratch: string): Promise<void> {
  const gitDir = await bareRepository(scratch)
  const git = folderGit(gitDir, folder, scratch)
  await git(['fetch', '--quiet', bundleFile, `${CHAT_FOLDER_REF}:${CHAT_FOLDER_REF}`])
  const entries = (await git(['ls-tree', '-r', '-z', CHAT_FOLDER_REF], { raw: true })).split('\0').filter(Boolean)
  if (entries.some((entry) => !KEPT_MODES.has(entry.slice(0, 6)))) throw new Error('The folder holds a link or a repository.')
  await git(['read-tree', CHAT_FOLDER_REF])
  await git(['checkout-index', '--all', '--force'])
}
