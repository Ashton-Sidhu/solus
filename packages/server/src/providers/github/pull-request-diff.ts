import { parsePatchFiles } from '@pierre/diffs'
import type { RepoRef } from '@solus/contracts/providers'
import { z } from 'zod'
import type { GitHubClient } from './octokit'

export const MAX_PULL_REQUEST_DIFF_BYTES = 8 * 1024 * 1024
const MAX_WITHHELD_DIFF_BYTES = 32 * 1024 * 1024
const MAX_WITHHELD_LINE_LENGTH = 1_000

const notAcceptableSchema = z.object({ status: z.literal(406) })

const OMITTED_PATCH = /^Binary files .+ differ$/m

type GithubPullRequestDiff =
  | { status: 'loaded'; patch: string; truncated: boolean }
  | { status: 'too-large' }
  | { status: 'refused' }

export async function readGithubPullRequestDiff(
  client: GitHubClient,
  repo: RepoRef,
  number: number,
  withheld?: { commitSha?: string },
): Promise<GithubPullRequestDiff> {
  const target = {
    owner: repo.owner,
    repo: repo.repo,
    mediaType: { format: 'diff' },
  }
  const request = withheld?.commitSha
    ? client.rest.repos.getCommit({ ...target, ref: withheld.commitSha })
    : client.rest.pulls.get({ ...target, pull_number: number })
  const response = await request.catch((error) => {
    if (notAcceptableSchema.safeParse(error).success) return null
    throw error
  })
  if (!response) return { status: 'refused' }
  const parsed = z.string().safeParse(response.data)
  if (!parsed.success) throw new Error('GitHub did not return the pull request diff as text.')
  const body = parsed.data
  if (Buffer.byteLength(body, 'utf8') > (withheld ? MAX_WITHHELD_DIFF_BYTES : MAX_PULL_REQUEST_DIFF_BYTES)) {
    return { status: 'too-large' }
  }
  return { status: 'loaded', patch: body, truncated: OMITTED_PATCH.test(body) }
}

export async function withheldGithubDiffPatch(patch: string, path: string): Promise<string | null> {
  const entry = 'diff --git '
  let start = patch.startsWith(entry) ? 0 : patch.indexOf(`\n${entry}`) + 1
  while (patch.startsWith(entry, start)) {
    const end = patch.indexOf(`\n${entry}`, start)
    const section = end === -1 ? patch.slice(start) : patch.slice(start, end)
    const hunk = section.indexOf('\n@@ ')
    if (hunk !== -1 && parsePatchFiles(section.slice(0, hunk))[0]?.files[0]?.name === path) {
      const lines = section.slice(hunk + 1).split('\n').map((line) => {
        if (!/^[ +\-]/.test(line) || line.length <= MAX_WITHHELD_LINE_LENGTH + 1) return line
        const cut = line.length - MAX_WITHHELD_LINE_LENGTH - 1
        return `${line.slice(0, MAX_WITHHELD_LINE_LENGTH + 1)} …[${cut.toLocaleString('en-US')} more characters]`
      })
      return `${section.slice(0, hunk)}\n${lines.join('\n')}`
    }
    if (end === -1) break
    start = end + 1
  }
  return null
}
