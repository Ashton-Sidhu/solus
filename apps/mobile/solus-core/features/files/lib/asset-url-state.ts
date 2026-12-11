import { isHostUnreachable } from '../../../lib/host-query'
import type { SignedAsset } from '../checkout-files'

export type AssetUrlFailureReason = 'disconnected' | 'failed' | 'missing-file-access'

export type AssetUrlState =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Failure'; readonly reason: AssetUrlFailureReason }
  | ({ readonly _tag: 'Success' } & SignedAsset)

export const ASSET_URL_LOADING: AssetUrlState = { _tag: 'Loading' }

export const ASSET_URL_FAILED: AssetUrlState = { _tag: 'Failure', reason: 'failed' }

const DISCONNECTED: AssetUrlState = { _tag: 'Failure', reason: 'disconnected' }

const MISSING_FILE_ACCESS: AssetUrlState = { _tag: 'Failure', reason: 'missing-file-access' }

const signedStates = new WeakMap<SignedAsset, AssetUrlState>()

export function assetUrlState(signed: { readonly data: SignedAsset | null; readonly error: Error | null }, mayReadFiles: boolean): AssetUrlState {
  if (signed.error !== null) {
    if (isHostUnreachable(signed.error)) return DISCONNECTED
    return mayReadFiles ? ASSET_URL_FAILED : MISSING_FILE_ACCESS
  }
  if (signed.data === null) return ASSET_URL_LOADING
  const shown = signedStates.get(signed.data)
  if (shown) return shown
  const state: AssetUrlState = { _tag: 'Success', ...signed.data }
  signedStates.set(signed.data, state)
  return state
}
