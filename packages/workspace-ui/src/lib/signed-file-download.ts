import { isSignedAssetPath } from '@solus/contracts/signed-asset-path'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'
import { localApi } from '@solus/client-core/local-api'

export function signedFileUrl(relativeUrl: string, origin: string): URL {
  if (!origin) throw new Error('The file host is disconnected.')
  if (!isSignedAssetPath(relativeUrl)) {
    throw new Error('The host returned an invalid file download URL.')
  }
  const url = new URL(relativeUrl, origin)
  if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new Error('The host returned an invalid file download URL.')
  }
  return url
}

/** Hand off a signed attachment to the client's download manager. */
export async function startSignedFileDownload(url: URL): Promise<void> {
  if (localApi.downloadHostAsset) {
    if (!await localApi.downloadHostAsset(url.href)) throw new Error('The desktop could not start the download.')
    return
  }
  const link = document.createElement('a')
  link.href = url.href
  link.download = ''
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  document.body.append(link)
  link.click()
  link.remove()
}

/** Fetch only the issuing host's signed asset. The bridge receives the resulting bytes. */
export async function downloadSignedFile(relativeUrl: string, origin: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(signedFileUrl(relativeUrl, origin), { signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
  if (response.status !== 200 || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new Error('The host could not send this file.')
  }
  const tooLarge = 'This file exceeds the 10 MiB transfer limit.'
  if (Number(response.headers.get('Content-Length')) > MAX_ATTACHMENT_UPLOAD_BYTES) {
    await response.body.cancel()
    throw new Error(tooLarge)
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_ATTACHMENT_UPLOAD_BYTES) {
        await reader.cancel()
        throw new Error(tooLarge)
      }
      chunks.push(new Uint8Array(value))
    }
  } finally {
    reader.releaseLock()
  }
  signal.throwIfAborted()
  return new Blob(chunks).arrayBuffer()
}
