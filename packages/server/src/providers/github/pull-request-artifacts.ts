import { z } from 'zod'
import type { RepoRef } from '@solus/contracts/providers'
import type { PullRequestArtifact, PullRequestArtifactDetail, PullRequestArtifactDraft } from '../types'
import type { GitHubClient } from './octokit'

const headers = { 'x-github-api-version': '2026-03-10' }
const ARTIFACTS_PER_PAGE = 30
const MAX_ARTIFACT_PAGES = 10
const HTML_TYPE = 'embedded_html'
const MAX_BODY_BYTES = 3_000_000

const actorSchema = z.object({ login: z.string() }).nullish()

const artifactSchema = z.object({
  number: z.number().int(),
  name: z.string(),
  type: z.string(),
  body: z.string(),
  creator: actorSchema,
  commit_oid: z.string().nullish(),
  updated_at: z.string().nullish(),
})

const detailSchema = z.object({
  artifact: artifactSchema,
  versions: z.array(z.object({
    version: z.number().int(),
    body: z.string(),
    commit_oid: z.string().nullish(),
    actor: actorSchema,
    created_at: z.string().nullish(),
  })),
  has_next_page: z.boolean().optional(),
})

function artifactOf(row: z.output<typeof artifactSchema>): PullRequestArtifact {
  return {
    number: row.number,
    name: row.name,
    format: row.type === HTML_TYPE ? 'html' : 'markdown',
    body: row.body,
    author: row.creator?.login ?? null,
    commitOid: row.commit_oid ?? null,
    updatedAt: row.updated_at ?? null,
  }
}

function target(repo: RepoRef, number: number) {
  return { owner: repo.owner, repo: repo.repo, pull_number: number, headers }
}

export async function listGithubPullRequestArtifacts(client: GitHubClient, repo: RepoRef, number: number): Promise<PullRequestArtifact[]> {
  const artifacts: PullRequestArtifact[] = []
  for (let page = 1; page <= MAX_ARTIFACT_PAGES; page++) {
    const { data } = await client.rest.request('GET /repos/{owner}/{repo}/pulls/{pull_number}/artifacts', {
      ...target(repo, number), commit_oid: 'all', per_page: ARTIFACTS_PER_PAGE, page,
    })
    const rows = z.array(artifactSchema).parse(data)
    artifacts.push(...rows.map(artifactOf))
    if (rows.length < ARTIFACTS_PER_PAGE) break
  }
  return artifacts
}

export async function readGithubPullRequestArtifact(
  client: GitHubClient, repo: RepoRef, number: number, artifactNumber: number,
): Promise<PullRequestArtifactDetail> {
  const { data } = await client.rest.request('GET /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{identifier}', {
    ...target(repo, number), identifier: String(artifactNumber),
  })
  const detail = detailSchema.parse(data)
  return {
    artifact: artifactOf(detail.artifact),
    versions: detail.versions.map((version) => ({
      version: version.version,
      body: version.body,
      author: version.actor?.login ?? null,
      commitOid: version.commit_oid ?? null,
      createdAt: version.created_at ?? null,
    })),
    hasMoreVersions: detail.has_next_page ?? false,
  }
}

export async function publishGithubPullRequestArtifact(
  client: GitHubClient, repo: RepoRef, number: number, draft: PullRequestArtifactDraft,
): Promise<{ artifact: PullRequestArtifact; created: boolean }> {
  const bodyBytes = Buffer.byteLength(JSON.stringify(draft.body))
  if (bodyBytes > MAX_BODY_BYTES) {
    throw new Error(`The body is ${bodyBytes} bytes, and GitHub accepts about ${MAX_BODY_BYTES}. Make it smaller: for example, use smaller images.`)
  }
  const { data, status } = await client.rest.request('PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{identifier}', {
    ...target(repo, number),
    identifier: draft.name,
    type: draft.format === 'html' ? HTML_TYPE : 'generic',
    body: draft.body,
    commit_oid: draft.commitOid,
  })
  return { artifact: artifactOf(artifactSchema.parse(data)), created: status === 201 }
}

export async function deleteGithubPullRequestArtifact(client: GitHubClient, repo: RepoRef, number: number, name: string): Promise<void> {
  await client.rest.request('DELETE /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{identifier}', {
    ...target(repo, number), identifier: name,
  })
}
