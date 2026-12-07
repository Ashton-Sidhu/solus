import { rm, stat } from 'fs/promises'
import type { TurnSnapshot } from '@solus/contracts/types'
import { runAsync } from './exec'


export const CODE_BUNDLE_MAX_BYTES = 200 * 1024 * 1024
const BUNDLE_TIMEOUT_MS = 10 * 60_000

const WRAP_AUTHOR_ENV: NodeJS.ProcessEnv = {
  GIT_AUTHOR_NAME: 'Solus Snapshot',
  GIT_AUTHOR_EMAIL: 'snapshot@solus.local',
  GIT_COMMITTER_NAME: 'Solus Snapshot',
  GIT_COMMITTER_EMAIL: 'snapshot@solus.local',
}

export interface TurnCodeState {
  sessionId: string
  snapshots: TurnSnapshot[]
  previousCommit: string
  headSha: string | null
  carried: string[]
}

export type TurnCodeBundle =
  | { kind: 'written'; refs: Record<string, string>; bytes: number }
  | { kind: 'empty' }
  | { kind: 'too-large'; bytes: number }

export function bundleRef(sessionId: string, name: string): string {
  return `refs/solus/sessions/${sessionId}/bundle/${name}`
}

async function treeOf(repoRoot: string, commit: string): Promise<string> {
  return runAsync('git', ['rev-parse', `${commit}^{tree}`], repoRoot)
}

export async function writeTurnCodeBundle(repoRoot: string, state: TurnCodeState, outFile: string): Promise<TurnCodeBundle> {
  const refs = new Map<string, string>()
  let previous = state.previousCommit
  for (const snapshot of state.snapshots) {
    if (snapshot.fromTreeSha !== await treeOf(repoRoot, previous)) {
      const date = `@${Math.floor(snapshot.timestamp / 1000)} +0000`
      refs.set(bundleRef(state.sessionId, `${snapshot.index}/from`), await runAsync('git', [
        'commit-tree', snapshot.fromTreeSha, '-p', previous, '-m', `solus-snapshot sid=${state.sessionId} turn=${snapshot.index} start`,
      ], repoRoot, { env: { ...WRAP_AUTHOR_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }))
    }
    refs.set(bundleRef(state.sessionId, `${snapshot.index}/to`), snapshot.sha)
    previous = snapshot.sha
  }
  if (state.headSha) refs.set(bundleRef(state.sessionId, 'head'), state.headSha)
  return writeCodeBundle(repoRoot, refs, state.carried, outFile)
}

export interface CheckpointCodeState {
  sessionId: string
  commit: string
  indexCommit?: string
  headSha: string | null
  carried: string[]
}

export async function checkpointCommit(repoRoot: string, sessionId: string, treeSha: string, parent: string, at: number): Promise<string> {
  const date = `@${Math.floor(at / 1000)} +0000`
  return runAsync('git', ['commit-tree', treeSha, '-p', parent, '-m', `solus-snapshot sid=${sessionId} checkpoint`],
    repoRoot, { env: { ...WRAP_AUTHOR_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
}

export async function writeCheckpointCodeBundle(repoRoot: string, state: CheckpointCodeState, outFile: string): Promise<TurnCodeBundle> {
  const refs = new Map([[bundleRef(state.sessionId, 'checkpoint'), state.commit]])
  if (state.indexCommit) refs.set(bundleRef(state.sessionId, 'checkpoint-index'), state.indexCommit)
  if (state.headSha) refs.set(bundleRef(state.sessionId, 'head'), state.headSha)
  return writeCodeBundle(repoRoot, refs, state.carried, outFile)
}

async function writeCodeBundle(repoRoot: string, refs: Map<string, string>, carried: string[], outFile: string): Promise<TurnCodeBundle> {
  if (!refs.size) return { kind: 'empty' }
  try {
    for (const [ref, sha] of refs) await runAsync('git', ['update-ref', ref, sha], repoRoot)
    try {
      await runAsync('git', ['bundle', 'create', outFile, ...refs.keys(), '--not', '--remotes=origin', ...carried], repoRoot, { timeout: BUNDLE_TIMEOUT_MS })
    } catch (error) {
      if (error instanceof Error && /empty bundle/i.test(error.message)) return { kind: 'empty' }
      throw error
    }
    const { size } = await stat(outFile)
    if (size > CODE_BUNDLE_MAX_BYTES) {
      await rm(outFile, { force: true })
      return { kind: 'too-large', bytes: size }
    }
    const included: Record<string, string> = {}
    for (const line of (await runAsync('git', ['bundle', 'list-heads', outFile], repoRoot)).split('\n').filter(Boolean)) {
      const [sha, ref] = line.split(' ')
      if (sha && ref) included[ref] = sha
    }
    return { kind: 'written', refs: included, bytes: size }
  } finally {
    for (const ref of refs.keys()) await runAsync('git', ['update-ref', '-d', ref], repoRoot).catch(() => {})
  }
}

export async function writeTurnDiffPatch(repoRoot: string, fromTree: string, toTree: string, outFile: string): Promise<boolean> {
  if (fromTree === toTree) return false
  await runAsync('git', ['-c', 'core.quotepath=false', 'diff', '--binary', `--output=${outFile}`, fromTree, toTree], repoRoot, { timeout: BUNDLE_TIMEOUT_MS })
  return true
}
