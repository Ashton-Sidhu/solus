import type { PrDiffFileContents, PrDiffFileContentsRequest, PrDiffRequest, PrDiffSlice, RepoRef } from '@solus/contracts/providers'
import { runAsync, runGitBytes } from '../git/exec'
import { decodeDiffText, showUtf16Text, type RunDiff } from '../git/utf16-diff'
import { ensureManagedPrCheckout } from './managed-pr-checkout'

type GuideRevision = Pick<PrDiffRequest, 'number' | 'baseSha' | 'headSha'>

async function guideCheckout(repo: RepoRef, request: GuideRevision): Promise<string> {
  const checkout = await ensureManagedPrCheckout(repo, { kind: 'pr', ...repo, ...request })
  return checkout.worktreePath
}

export async function readPrGuidePatch(repo: RepoRef, request: PrDiffRequest): Promise<PrDiffSlice> {
  const cwd = await guideCheckout(repo, request)
  return readGuidePatchAt(cwd, request)
}

export async function readGuidePatchAt(cwd: string, request: Pick<GuideRevision, 'baseSha' | 'headSha'>): Promise<PrDiffSlice> {
  const run: RunDiff = (format) => runAsync('git', [
    '-c', 'core.quotepath=false', 'diff', ...format, '--end-of-options', request.baseSha, request.headSha, '--',
  ], cwd, { maxBuffer: 50 * 1024 * 1024, raw: true })
  const patch = await showUtf16Text(await run(['--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/']), run, cwd)
  return { patch, truncated: false, nextCursor: null }
}

export async function readPrGuideFileContents(repo: RepoRef, request: PrDiffFileContentsRequest): Promise<PrDiffFileContents> {
  const cwd = await guideCheckout(repo, request)
  return readGuideFileContentsAt(cwd, request)
}

export async function readGuideFileContentsAt(cwd: string, request: PrDiffFileContentsRequest): Promise<PrDiffFileContents> {
  const read = async (sha: string, path: string) =>
    decodeDiffText(await runGitBytes(['show', `${sha}:${path}`], cwd, { maxBuffer: 20 * 1024 * 1024 }))
  const [oldContents, newContents] = await Promise.all([
    request.changeType === 'new' ? '' : read(request.baseSha, request.oldPath),
    request.changeType === 'deleted' ? '' : read(request.headSha, request.newPath),
  ])
  return { oldContents, newContents }
}
