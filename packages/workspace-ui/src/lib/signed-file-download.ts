import { localApi } from '@solus/client-core/local-api'
import { isSignedAssetPath } from '@solus/contracts/signed-asset-path'
import { MAX_ATTACHMENT_UPLOAD_BYTES } from '@solus/contracts/rpc'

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

export async function saveSignedUrl(src: string, name = ''): Promise<void> {
  if (localApi.downloadHostAsset && (await localApi.downloadHostAsset(src).catch(() => false))) return
  const link = document.createElement('a')
  link.href = src
  link.download = name
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  document.body.append(link)
  link.click()
  link.remove()
}

export async function downloadSignedFile(relativeUrl: string, origin: string, signal: AbortSignal, maxBytes = MAX_ATTACHMENT_UPLOAD_BYTES): Promise<ArrayBuffer> {
  const response = await fetch(signedFileUrl(relativeUrl, origin), { signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
  return readFileBytes(response, signal, maxBytes)
}

export async function readFileBytes(response: Response, signal: AbortSignal, maxBytes = MAX_ATTACHMENT_UPLOAD_BYTES): Promise<ArrayBuffer> {
  if (response.status !== 200 || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new Error('The host could not send this file.')
  }
  const tooLarge = 'This file exceeds the ' + maxBytes / 1024 / 1024 + ' MiB transfer limit. Use Save file instead.'
  if (Number(response.headers.get('Content-Length')) > maxBytes) {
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
      if (size > maxBytes) {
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
