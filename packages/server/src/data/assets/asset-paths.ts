import { join } from 'path'
import { dataDir } from '../../platform/paths'

export const ASSET_ID = /^[a-f0-9]{64}\.[a-z0-9][a-z0-9+_-]{0,15}$/

export function storedAssetPath(assetId: string, assetsDir = join(dataDir(), 'assets')): string {
  if (!ASSET_ID.test(assetId)) throw new Error('The asset id is invalid.')
  return join(assetsDir, assetId)
}
