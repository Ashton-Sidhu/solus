import { readFile, stat } from 'fs/promises'
import { z } from 'zod'
import type { GitHubClient } from './octokit'
import type { DraftReview } from '@solus/contracts/providers'
import { storedAssetPath } from '../../data/assets/asset-paths'
import { assetReferencesIn, withPublishedAssets, type AssetReference } from '../../data/tasks/task-assets'
import { createLogger } from '../../logger'

const log = createLogger('main', 'github-asset-upload')

const UPLOAD_ORIGIN = 'https://uploads.github.com'

const uploadResponseSchema = z.object({ url: z.string().min(1) })

const MEGABYTE = 1024 * 1024

export type GithubAssetKind = 'image' | 'video'

interface UploadableAssetType {
  contentType: string
  maxBytes: number
  kind: GithubAssetKind
}

export const GITHUB_UPLOADABLE_ASSETS = new Map<string, UploadableAssetType>([
  ['png', { contentType: 'image/png', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['jpg', { contentType: 'image/jpeg', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['jpeg', { contentType: 'image/jpeg', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['gif', { contentType: 'image/gif', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['webp', { contentType: 'image/webp', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['svg', { contentType: 'image/svg+xml', maxBytes: 10 * MEGABYTE, kind: 'image' }],
  ['mp4', { contentType: 'video/mp4', maxBytes: 100 * MEGABYTE, kind: 'video' }],
  ['mov', { contentType: 'video/quicktime', maxBytes: 100 * MEGABYTE, kind: 'video' }],
  ['webm', { contentType: 'video/webm', maxBytes: 100 * MEGABYTE, kind: 'video' }],
])

const UPLOAD_PERMISSIONS = new Set(['admin', 'maintain', 'write'])

export type GithubAssetUploadReason =
  | 'permission'
  | 'rejected-file'
  | 'unsupported-file'
  | 'unsupported-token'
  | 'rate-limited'
  | 'transport'

export class GithubAssetUploadError extends Error {
  readonly reason: GithubAssetUploadReason

  constructor(reason: GithubAssetUploadReason, message: string) {
    super(message)
    this.name = 'GithubAssetUploadError'
    this.reason = reason
  }
}

export interface GithubUploadTarget {
  repositoryId: number
  permission: string
}


const targetCache = new Map<string, GithubUploadTarget>()

export async function resolveUploadTarget(client: GitHubClient, owner: string, repo: string): Promise<GithubUploadTarget> {
  const key = `${owner}/${repo}`
  const cached = targetCache.get(key)
  if (cached) return cached

  const { data } = await client.rest.repos.get({ owner, repo })
  const permissions = data.permissions
  const permission = permissions?.admin
    ? 'admin'
    : permissions?.maintain
      ? 'maintain'
      : permissions?.push
        ? 'write'
        : 'read'
  const target = { repositoryId: data.id, permission }
  targetCache.set(key, target)
  return target
}

function assertCanUpload(target: GithubUploadTarget, assetType: UploadableAssetType, size: number): void {
  if (target.repositoryId <= 0) {
    throw new GithubAssetUploadError('permission', 'Solus could not identify the repository to attach this file to.')
  }
  if (!UPLOAD_PERMISSIONS.has(target.permission)) {
    throw new GithubAssetUploadError('permission', 'Attaching files needs write access to the repository.')
  }
  if (size === 0) {
    throw new GithubAssetUploadError('unsupported-file', 'The file is empty.')
  }
  if (size > assetType.maxBytes) {
    const limit = Math.round(assetType.maxBytes / MEGABYTE)
    throw new GithubAssetUploadError('unsupported-file', `GitHub accepts ${assetType.kind}s up to ${limit} MB.`)
  }
}

function assetTypeFor(assetId: string): UploadableAssetType {
  const extension = assetId.split('.').pop() ?? ''
  const assetType = GITHUB_UPLOADABLE_ASSETS.get(extension)
  if (!assetType) {
    throw new GithubAssetUploadError('unsupported-file', `GitHub does not accept .${extension} attachments.`)
  }
  return assetType
}

export async function uploadGithubAsset(
  client: GitHubClient,
  target: GithubUploadTarget,
  assetId: string,
  options: { assetsDir?: string } = {},
): Promise<string> {
  const assetType = assetTypeFor(assetId)
  const path = storedAssetPath(assetId, options.assetsDir)
  const size = (await stat(path)).size
  assertCanUpload(target, assetType, size)

  const token = client.credential.token
  const url = new URL('/user-attachments/assets', UPLOAD_ORIGIN)
  url.searchParams.set('name', assetId)
  url.searchParams.set('content_type', assetType.contentType)
  url.searchParams.set('repository_id', String(target.repositoryId))

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/octet-stream',
        accept: 'application/vnd.github+json',
        'user-agent': 'Solus',
      },
      body: await readFile(path),
    })
  } catch (error) {
    throw new GithubAssetUploadError('transport', `Solus could not reach GitHub to upload the attachment: ${String(error)}`)
  }

  if (!response.ok) throw await uploadFailure(response)

  const parsed = uploadResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) {
    throw new GithubAssetUploadError('transport', 'GitHub accepted the attachment but returned no URL for it.')
  }
  log.info('github_asset_uploaded', { assetId, repositoryId: target.repositoryId })
  return parsed.data.url
}

export function githubAssetMarkdown(reference: AssetReference, url: string): string {
  if (GITHUB_UPLOADABLE_ASSETS.get(reference.extension)?.kind === 'video') return `\n\n${url}\n\n`
  const label = reference.label || reference.assetId
  if (reference.extension === 'svg' || !reference.isImage) return `[${label}](${url})`
  return `![${label}](${url})`
}

export async function withPublishedReviewAssets(
  review: DraftReview,
  publish: (assetId: string) => Promise<string>,
): Promise<DraftReview> {
  const references = [review.body, ...review.comments.map((comment) => comment.body)].flatMap(assetReferencesIn)
  const urlByAssetId = new Map<string, string>()
  for (const { assetId } of references) {
    if (!urlByAssetId.has(assetId)) urlByAssetId.set(assetId, await publish(assetId))
  }
  return {
    ...review,
    body: withPublishedAssets(review.body, urlByAssetId, githubAssetMarkdown),
    comments: review.comments.map((comment) => ({
      ...comment,
      body: withPublishedAssets(comment.body, urlByAssetId, githubAssetMarkdown),
    })),
  }
}

async function uploadFailure(response: Response): Promise<GithubAssetUploadError> {
  const detail = await response.text().catch(() => '')
  switch (response.status) {
    case 404:
      return new GithubAssetUploadError('permission', 'Attaching files needs write access to the repository.')
    case 422:
      return new GithubAssetUploadError('rejected-file', `GitHub rejected the attachment. ${detail}`.trim())
    case 429: {
      const retryAfter = retryAfterSeconds(response.headers.get('retry-after'))
      return new GithubAssetUploadError(
        'rate-limited',
        retryAfter === null
          ? 'GitHub rate limited the upload; retry later.'
          : `GitHub rate limited the upload; retry after ${retryAfter} seconds.`,
      )
    }
    default:
      return new GithubAssetUploadError('transport', `GitHub refused the upload with status ${response.status}. ${detail}`.trim())
  }
}

function retryAfterSeconds(header: string | null): number | null {
  if (!header) return null
  if (/^\d+$/.test(header.trim())) return Number(header.trim())
  const date = Date.parse(header)
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - Date.now()) / 1000))
}
