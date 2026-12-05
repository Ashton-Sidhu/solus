
const ASSET_ID = String.raw`[a-f0-9]{64}\.[a-z0-9][a-z0-9+_-]{0,15}`

const ASSET_REFERENCE = new RegExp(
  String.raw`(!?)\[([^\]]*)\]\(asset:\/\/(${ASSET_ID})\)|(?:^|[\s(])asset:\/\/(${ASSET_ID})(?=$|[\s)])`,
  'gi',
)

export interface AssetReference {
  assetId: string
  extension: string
  label: string
  isImage: boolean
}

export function containsLocalAsset(body: string): boolean {
  return assetReferencesIn(body).length > 0
}

export function assetReferencesIn(body: string): AssetReference[] {
  const references: AssetReference[] = []
  for (const match of body.matchAll(ASSET_REFERENCE)) {
    const assetId = (match[3] ?? match[4] ?? '').toLowerCase()
    if (!assetId) continue
    references.push({
      assetId,
      extension: assetId.split('.').pop() ?? '',
      label: match[2] ?? '',
      isImage: match[1] === '!',
    })
  }
  return references
}

export function withPublishedAssets(
  body: string,
  urlByAssetId: Map<string, string>,
  renderReference: (reference: AssetReference, url: string) => string,
): string {
  return body.replace(ASSET_REFERENCE, (raw, bang: string, label: string, linkedId: string, bareId: string) => {
    const assetId = (linkedId ?? bareId ?? '').toLowerCase()
    const url = urlByAssetId.get(assetId)
    if (!url) return raw
    const rendered = renderReference(
      { assetId, extension: assetId.split('.').pop() ?? '', label: label ?? '', isImage: bang === '!' },
      url,
    )
    if (!linkedId) {
      const separator = raw.slice(0, raw.length - `asset://${bareId}`.length)
      return `${separator}${rendered}`
    }
    return rendered
  })
}
