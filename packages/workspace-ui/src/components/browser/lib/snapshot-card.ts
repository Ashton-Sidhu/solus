import type { BrowserSnapshotRef } from '@solus/contracts/browser-types'

export function snapshotAddress(snapshot: BrowserSnapshotRef): string {
  try {
    const url = new URL(snapshot.url)
    return `${url.host}${url.pathname}${url.search}`
  } catch {
    return snapshot.url
  }
}

export function snapshotHref(snapshot: BrowserSnapshotRef): string {
  return `asset://${snapshot.assetId}`
}
