export const SOURCE_CONTROL_MEDIA_ASSET = 'github-media' as const;

export type AssetResource =
  | { readonly _tag: 'workspace-file'; readonly threadId: string; readonly path: string }
  | {
      readonly _tag: 'media-file'
      readonly threadId: string
      readonly path: string
      readonly disposition?: 'attachment'
      readonly hostOnly?: true
    }
  | {
      readonly _tag: 'draft-workspace-file'
      readonly cwd: string
      readonly path: string
      readonly disposition?: 'attachment'
    }
  | {
      readonly _tag: 'attachment'
      readonly attachmentId: string
      readonly fileName?: string
      readonly mimeType?: string
      readonly disposition?: 'inline' | 'attachment'
    }
  | {
      readonly _tag: 'tool-output-image'
      readonly threadId: string
      readonly itemId: string
      readonly index: number
    }
  | {
      readonly _tag: typeof SOURCE_CONTROL_MEDIA_ASSET
      readonly cwd: string
      readonly url: string
      readonly repository?: string
    }

const ASSET_NOT_FOUND = 'AssetWorkspaceAssetNotFoundError'

type AssetNotFoundError = Error & {
  readonly _tag: typeof ASSET_NOT_FOUND
  readonly resource: AssetResource
  readonly checkedPath?: string
}

export function assetNotFoundError(resource: AssetResource, checkedPath?: string): AssetNotFoundError {
  const message =
    resource._tag === 'media-file'
      ? 'Media file was not found.'
      : resource._tag === 'tool-output-image'
        ? 'Tool output image was not found.'
        : 'Workspace asset was not found.'
  return Object.assign(new Error(message), {
    name: ASSET_NOT_FOUND,
    _tag: ASSET_NOT_FOUND as typeof ASSET_NOT_FOUND,
    resource,
    ...(checkedPath === undefined ? {} : { checkedPath }),
  })
}

export function isAssetNotFoundError(error: unknown): error is AssetNotFoundError {
  return (
    typeof error === 'object' &&
    error !== null &&
    '_tag' in error &&
    error._tag === ASSET_NOT_FOUND &&
    'resource' in error &&
    typeof error.resource === 'object' &&
    error.resource !== null
  )
}
