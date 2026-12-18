import { z } from 'zod'
import { isAbsolute, join } from 'node:path'
import { inlineLocalImages } from '@solus/contracts/html-local-images'
import { prArtifactNameError, type PrArtifactFormat } from '@solus/contracts/pr-artifacts'
import { cutText } from '@solus/contracts/text-cut'
import { workRecord } from '@solus/contracts/solus-api/records'
import { SolusApiError } from '../../../admission/workspace-error'
import { networkResources, pullRequestArtifactOfWork, withScriptStarter, type WorkPullRequestArtifact } from '../../../data/works/artifact-page'
import { workspaceToolContext } from '../../../data/workspace/tool-context'
import { assertPathInScope } from '../../../data/sessions/guest-path-scope'
import { resolveHomePath } from '../../../platform/paths'
import { NO_PULL_REQUEST_ARTIFACTS, type PullRequestArtifact } from '../../../providers/types'
import type { PullRequest } from '@solus/contracts/providers'
import type { CodeHost } from '../../../prs/code-host'
import type { ToolSession } from './pull-request-tools'
import { readWorkFile, turnImages } from './work-file'

const BODY_PAGE_CHARS = 60_000
const EMBEDDED_DATA = /data:([\w.+-]+\/[\w.+-]+);base64,[A-Za-z0-9+/=]+/g

export const artifactName = z.string().trim().superRefine((name, context) => {
  const error = prArtifactNameError(name)
  if (error) context.addIssue({ code: 'custom', message: error })
})

export const artifactSelector = z.union([
  z.number().int().positive().transform((number) => ({ number })),
  z.string().trim().min(1).transform((name) => ({ name })),
])
export type ArtifactSelector = z.output<typeof artifactSelector>

function describesHead(commitOid: string | null, headSha: string): boolean | null {
  return commitOid === null ? null : commitOid === headSha
}

function artifactRow(artifact: PullRequestArtifact, headSha: string) {
  const { number, name, format, author, commitOid, updatedAt } = artifact
  return { number, name, format, author, commitOid, describesHead: describesHead(commitOid, headSha), updatedAt }
}

export async function listArtifacts({ repo, provider: { review } }: CodeHost, number: number, headSha: string) {
  if (!review.listPullRequestArtifacts) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  const artifacts = await review.listPullRequestArtifacts(repo, number)
  return artifacts.map((artifact) => ({ ...artifactRow(artifact, headSha), bodyLength: artifact.body.length }))
}

export async function artifactNumberOf({ repo, provider: { review } }: CodeHost, number: number, artifact: ArtifactSelector): Promise<number> {
  if ('number' in artifact) return artifact.number
  if (!review.listPullRequestArtifacts) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  const found = (await review.listPullRequestArtifacts(repo, number)).find((entry) => entry.name === artifact.name)
  if (!found) throw new Error(`#${number} has no artifact named "${artifact.name}". Pass include ["artifacts"] to list them.`)
  return found.number
}

export async function readArtifact(
  { repo, provider: { review } }: CodeHost, number: number, headSha: string,
  input: { artifact: number; version?: number; offset: number },
) {
  if (!review.readPullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  const { artifact, versions, hasMoreVersions } = await review.readPullRequestArtifact(repo, number, input.artifact)
  const version = input.version === undefined ? undefined : versions.find((entry) => entry.version === input.version)
  if (input.version !== undefined && !version) {
    throw new Error(`Artifact ${input.artifact} has no version ${input.version} in its newest ${versions.length} versions.`)
  }
  const body = (version ?? artifact).body.replace(EMBEDDED_DATA, (data, type) => `[embedded ${type}, ${data.length} characters]`)
  const part = cutText(body.slice(input.offset), BODY_PAGE_CHARS)
  const nextOffset = input.offset + part.length
  return {
    ...artifactRow(version ? { ...artifact, commitOid: version.commitOid, author: version.author, updatedAt: version.createdAt } : artifact, headSha),
    version: version?.version ?? null,
    body: part,
    nextOffset: nextOffset < body.length ? nextOffset : null,
    versions: versions.map(({ version, author, commitOid, createdAt }) => ({ version, author, commitOid, createdAt })),
    moreVersions: hasMoreVersions,
  }
}

interface ArtifactSource {
  format?: PrArtifactFormat
  body?: string
  bodyPath?: string
  workId?: string
}

async function workDraft(session: ToolSession, workId: string, format: PrArtifactFormat | undefined): Promise<WorkPullRequestArtifact> {
  const { operations, context } = await workspaceToolContext(session.sessionId)
  const loaded = await operations.getWork(context, workId).catch((error) => {
    if (error instanceof SolusApiError && error.status === 404) return null
    throw error
  })
  if (!loaded) throw new Error(`No work found with id "${workId}".`)
  const work = workRecord(loaded)
  const draft = pullRequestArtifactOfWork(work)
  if (format && format !== draft.format) throw new Error(`"${work.title}" is ${work.type === 'artifact' ? 'an artifact' : 'a document'}: its format is ${draft.format}. Omit format.`)
  return draft
}

async function draftBody(session: ToolSession, input: ArtifactSource): Promise<WorkPullRequestArtifact & { missingImages: string[] }> {
  if ([input.body, input.bodyPath, input.workId].filter((source) => source !== undefined).length !== 1) {
    throw new Error('Pass one of body, bodyPath, or workId.')
  }
  if (input.workId !== undefined) return { ...await workDraft(session, input.workId, input.format), missingImages: [] }
  const { format } = input
  if (!format) throw new Error('Pass format with body or bodyPath.')
  let body = input.body ?? ''
  if (input.bodyPath !== undefined) {
    const path = input.bodyPath.startsWith('~/') || isAbsolute(input.bodyPath) ? resolveHomePath(input.bodyPath) : join(session.cwd, input.bodyPath)
    assertPathInScope('gitRunAction', session.principal, path)
    const file = await readWorkFile(format === 'html' ? 'html_path' : 'markdown_path', path, session)
    if ('error' in file) throw new Error(file.error.replace(/^(?:html|markdown)_path/, 'bodyPath'))
    body = file.body
  }
  if (!body.trim()) throw new Error('The artifact body is empty.')
  if (format !== 'html') return { format, body, missingImages: [], blockedResources: [] }
  const inlined = await inlineLocalImages(body, turnImages(session))
  return { format, body: withScriptStarter(inlined.html), missingImages: inlined.missing, blockedResources: networkResources(inlined.html) }
}

export const artifactPublishInput = z.object({
  name: artifactName.describe('The stable name that reviewers see, such as "Visual comparison". Publishing a name again adds a version; it does not make a second artifact.'),
  format: z.enum(['markdown', 'html']).optional().describe('Required with body or bodyPath. A work has its own format.'),
  body: z.string().optional().describe('The Markdown or the HTML. Pass one of body, bodyPath, or workId.'),
  bodyPath: z.string().trim().min(1).optional().describe('A .md or .html file on this host. A relative path starts at the checkout.'),
  workId: z.string().trim().min(1).optional().describe('A Solus work: an artifact from render_artifact goes up as its page with the Solus theme, a document as its Markdown.'),
  commit: z.string().regex(/^[0-9a-f]{40}$/).optional().describe('The full ID of the commit that the artifact describes. Default: the head commit of the PR.'),
}).strict().describe('Publish a GitHub artifact: evidence that helps a reviewer understand or verify the change, such as a visual comparison, a walkthrough, a benchmark report, or an architecture overview. An HTML artifact must be one self-contained page. GitHub blocks all network access: put each script, style, image, and font in the page, and do not fetch data. blockedResources in the result lists the network addresses that the page still names. Solus makes the scripts of the page run on GitHub and writes local images into the page, as render_artifact does. eval, new Function, localStorage, audio, and video do not work there. Push the commits that the artifact describes first. GitHub keeps every version, and everyone who can read the PR can read the artifact: never publish secrets, private session content, or results that you did not verify.')

export async function artifactDraft(session: ToolSession, input: z.output<typeof artifactPublishInput>) {
  if (!session.provider.review.publishPullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  return draftBody(session, input)
}

export async function publishArtifact(
  { repo, provider: { review } }: CodeHost, pr: Pick<PullRequest, 'number' | 'headSha'>,
  input: z.output<typeof artifactPublishInput>, draft: Awaited<ReturnType<typeof artifactDraft>>,
) {
  if (!review.publishPullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  const { artifact, created } = await review.publishPullRequestArtifact(repo, pr.number, {
    name: input.name, format: draft.format, body: draft.body, commitOid: input.commit ?? pr.headSha,
  })
  return {
    ...artifactRow(artifact, pr.headSha), created,
    ...(draft.missingImages.length && { missingImages: draft.missingImages }),
    ...(draft.blockedResources.length && { blockedResources: draft.blockedResources }),
  }
}

export async function deleteArtifact({ repo, provider: { review } }: CodeHost, number: number, name: string): Promise<void> {
  if (!review.deletePullRequestArtifact) throw new Error(NO_PULL_REQUEST_ARTIFACTS)
  await review.deletePullRequestArtifact(repo, number, name)
}
