import { sameItems } from '@solus/client-core/keep-equal'
import { HostRpcError } from '@solus/client-core/rpc-error'
import { joinHostPath } from '@solus/contracts/host-path'
import type { Permission } from '@solus/contracts/permissions'
import type { DirectoryEntry, FileMatch, FilePreviewRequest, FilePreviewResult } from '@solus/contracts/types'
import { HostQuery, type HostQueryDeps } from '../../lib/host-query'
import type { Listeners } from '../../lib/listeners'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import type { CheckoutIndex } from './lib/file-tree'


export type CheckoutPreview = Extract<FilePreviewResult, { ok: true }> | { readonly kind: 'directory' }

export type CheckoutAsset = { cwd: string; sessionId?: string; revision?: string | null } & (
  | { path: string; assetId?: never; name?: never; download?: boolean }
  | { assetId: string; path?: never; name?: string; download?: never }
)

export interface SignedAsset {
  readonly url: string
  readonly expiresAt: number
  readonly revision?: string
  readonly imageDimensions?: { readonly width: number; readonly height: number }
}

export interface ListingInput {
  readonly cwd: string
  readonly directoryPath: string
}

export interface PreviewInput {
  readonly cwd: string
  readonly path: string
  readonly line?: number
}

export interface TextPageInput {
  readonly cwd: string
  readonly path: string
  readonly index: number
  readonly revision: string
}

export interface FileSearchInput {
  readonly roots: readonly string[]
  readonly query: string
  readonly limit: number
}

export interface CheckoutFilesDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  organizationId: () => string | null
  may: (hostId: string, permission: Permission) => boolean
  resumed?: Pick<Listeners, 'subscribe'>
}

const FILES_UNAVAILABLE = new Error('Host files are unavailable.')

const ASSET_STALE_MS = 30 * 60_000

export function isMissingAsset(error: unknown): boolean {
  return error instanceof HostRpcError && error.message.startsWith('ENOENT: ')
}

function keptIndex(next: CheckoutIndex, shown: CheckoutIndex): CheckoutIndex {
  return next.truncated === shown.truncated && sameItems(next.files, shown.files) && sameItems(next.emptyDirectories, shown.emptyDirectories) ? shown : next
}

function keptPreview(next: CheckoutPreview, shown: CheckoutPreview): CheckoutPreview {
  const nextText = next.kind === 'text' ? next.contents : ''
  const shownText = shown.kind === 'text' ? shown.contents : ''
  if (nextText !== shownText) return next
  return JSON.stringify({ ...next, contents: '' }) === JSON.stringify({ ...shown, contents: '' }) ? shown : next
}

export class CheckoutFiles {
  readonly listings: HostQuery<ListingInput, readonly DirectoryEntry[]>
  readonly indexes: HostQuery<{ readonly cwd: string }, CheckoutIndex>
  readonly previews: HostQuery<PreviewInput, CheckoutPreview>
  readonly textPages: HostQuery<TextPageInput, string>
  readonly assets: HostQuery<CheckoutAsset, SignedAsset>
  readonly search: HostQuery<FileSearchInput, readonly FileMatch[]>

  constructor(private readonly deps: CheckoutFilesDeps) {
    const query = <I, T>(options: Pick<HostQueryDeps<I, T>, 'read' | 'retain' | 'staleTimeMs'>) => new HostQuery<I, T>({
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      resumed: deps.resumed,
      ...options,
      read: (connection, input, context) => {
        if (!deps.may(connection.hostId, 'host.files.read')) throw FILES_UNAVAILABLE
        return options.read(connection, input, context)
      },
    })
    this.listings = query<ListingInput, readonly DirectoryEntry[]>({
      read: async (connection, { cwd, directoryPath }) => {
        const result = await connection.api.listDirectory(directoryPath ? joinHostPath(cwd, directoryPath) : cwd, true, false, cwd)
        if (result.error) throw new Error(result.error)
        return result.entries
      },
    })
    this.indexes = query({
      retain: keptIndex,
      read: async (connection, { cwd }) => {
        const result = await connection.api.listProjectFiles(projectContext(cwd, deps.organizationId()), { cwd, includeEmptyDirectories: true })
        if (!result.ok) throw new Error(result.error)
        return { files: result.files, emptyDirectories: result.emptyDirectories ?? [], truncated: result.truncated }
      },
    })
    this.previews = query({
      retain: keptPreview,
      read: async (connection, { cwd, path, line }) => {
        const request: FilePreviewRequest = { cwd, path, textPage: { index: 0, ...(line && { line }) } }
        const result = await connection.api.readProjectFile(projectContext(cwd, deps.organizationId()), request)
        if (result.ok) return result
        if (result.isDirectory) return { kind: 'directory' }
        throw new Error(result.error)
      },
    })
    this.textPages = query({
      read: async (connection, { cwd, path, index, revision }) => {
        const result = await connection.api.readProjectFile(projectContext(cwd, deps.organizationId()), { cwd, path, textPage: { index, revision } })
        if (!result.ok) throw new Error(result.error)
        if (result.kind !== 'text' || result.page?.index !== index) throw new Error('The host could not send this page.')
        return result.contents
      },
    })
    this.assets = query({
      staleTimeMs: ASSET_STALE_MS,
      read: (connection, asset) => this.sign(connection, asset),
    })
    this.search = query<FileSearchInput, readonly FileMatch[]>({
      read: async (connection, { roots, query: text, limit }) => (await connection.api.searchFiles(text, [...roots])).files.slice(0, limit),
    })
  }

  listingKey(hostId: string, cwd: string, directoryPath: string): string {
    return this.listings.key(hostId, { cwd, directoryPath })
  }

  indexKey(hostId: string, cwd: string): string {
    return this.indexes.key(hostId, { cwd })
  }

  previewKey(hostId: string, cwd: string, path: string, line?: number | null): string {
    return this.previews.key(hostId, { cwd, path, ...(line && { line }) })
  }

  textPageKey(hostId: string, cwd: string, path: string, index: number, revision: string): string {
    return this.textPages.key(hostId, { cwd, path, index, revision })
  }

  async signAsset(hostId: string, asset: CheckoutAsset): Promise<SignedAsset | null> {
    const connection = this.deps.connectionFor(hostId)
    if (connection?.state.readiness !== 'ready' || !this.deps.may(hostId, 'host.files.read')) return null
    const scope = this.deps.scope()
    const generation = connection.state.sessionGeneration
    const signed = await this.sign(connection, asset)
    const isCurrent = this.deps.connectionFor(hostId) === connection && connection.state.sessionGeneration === generation && this.deps.scope() === scope
    return isCurrent ? signed : null
  }

  forgetHost(hostId: string): void {
    this.listings.forgetHost(hostId)
    this.indexes.forgetHost(hostId)
    this.previews.forgetHost(hostId)
    this.textPages.forgetHost(hostId)
    this.assets.forgetHost(hostId)
    this.search.forgetHost(hostId)
  }

  forgetScope(): void {
    this.listings.forgetScope()
    this.indexes.forgetScope()
    this.previews.forgetScope()
    this.textPages.forgetScope()
    this.assets.forgetScope()
    this.search.forgetScope()
  }

  private async sign(connection: HostConnection, asset: CheckoutAsset): Promise<SignedAsset> {
    const context = projectContext(asset.cwd, this.deps.organizationId())
    if (asset.sessionId) context.session.sessionId = asset.sessionId
    const signed = await connection.api.assetCreateUrl(
      context,
      asset.assetId !== undefined
        ? { assetId: asset.assetId, ...(asset.name && { name: asset.name }) }
        : { path: asset.path, ...(asset.download && { download: true }) },
    )
    return {
      url: new URL(signed.relativeUrl, new URL(connection.transport.serverUrl).origin).toString(),
      expiresAt: signed.expiresAt,
      ...(signed.revision && { revision: signed.revision }),
      ...(signed.imageDimensions && { imageDimensions: signed.imageDimensions }),
    }
  }
}
