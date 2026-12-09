import { localApi } from '@solus/client-core/local-api'
import { hostPathBaseName } from '@solus/contracts/host-path'
import { serverConnections } from '@solus/client-core/server-connections'
import type { IpcContext } from '@solus/contracts/types'
import { ownerWindowOf } from './owner-window'
import { toasts } from './toasts'
import { assetSignerFor } from './host-asset-signer'
import { IMAGE_FILE_EXTENSIONS, mimeTypeFor } from '@solus/contracts/media-types'
import { downloadSignedFile, readFileBytes } from './signed-file-download'

type FileDragSource =
  | ({ serverId: string; ctx?: IpcContext; name?: string } & ({ path: string } | { assetId: string }))
  | { imageUrl: string; name?: string }

async function prepare(source: FileDragSource, signal: AbortSignal): Promise<string | null> {
  if ('imageUrl' in source) {
    if (!/^(?:data:image\/|blob:|https?:\/\/)/i.test(source.imageUrl)) throw new Error('The image source is unavailable.')
    const response = await fetch(source.imageUrl, { signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
    const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
    if (!mime?.startsWith('image/')) {
      await response.body?.cancel()
      throw new Error('The source did not return an image.')
    }
    const extension = IMAGE_FILE_EXTENSIONS.find(ext => mimeTypeFor('image.' + ext) === mime)
    const base = source.name || 'image'
    const name = extension && mimeTypeFor(base) !== mime ? `${base}.${extension}` : base
    return await localApi.prepareFileDrag?.(name, await readFileBytes(response, signal)) ?? null
  }
  const { serverId, ctx } = source
  const name = source.name || ('path' in source ? hostPathBaseName(source.path) : source.assetId) || 'attachment'
  const api = await assetSignerFor(serverId, serverConnections.apiFor(serverId))
  const request = 'path' in source ? { path: source.path, name, download: true } : { assetId: source.assetId, name }
  const { relativeUrl } = await api.assetCreateUrl(ctx, request)
  const origin = serverConnections.httpOriginFor(serverId)
  return await localApi.prepareFileDrag?.(name, await downloadSignedFile(relativeUrl, origin, signal)) ?? null
}

export function fileDrag(node: HTMLElement, sourceFor: (target: HTMLElement) => FileDragSource | null) {
  const platform = localApi.getPlatform?.()
  if ((platform !== 'darwin' && platform !== 'win32') || !localApi.startFileDrag) return
  const lifetime = new AbortController()
  let gesture: AbortController | undefined

  const options = { signal: lifetime.signal }
  node.addEventListener('pointerover', (event) => {
    if (!(event.target instanceof HTMLElement)) return
    const target = event.target.closest<HTMLElement>('[data-file-ref]') ?? node
    target.draggable = !!sourceFor(target)
  }, options)
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>('[data-file-ref]') ?? node
    const source = sourceFor(target)
    if (!source) return
    target.draggable = true
    gesture?.abort()
    gesture = new AbortController()
    const current = gesture
    for (const end of ['pointerup', 'pointercancel', 'blur']) {
      ownerWindowOf(node).addEventListener(end, () => current.abort(), { once: true, signal: current.signal })
    }
  }, options)
  node.addEventListener('dragstart', (event) => {
    if (!(event.target instanceof HTMLElement)) return
    const source = sourceFor(event.target)
    if (!source) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const current = gesture
    if (!current || current.signal.aborted) return
    void prepare(source, current.signal).then(async (token) => {
      if (lifetime.signal.aborted || current.signal.aborted) return
      if (!token || !(await localApi.startFileDrag?.(token))) throw new Error('The file is unavailable on this computer.')
    }).catch((error) => {
      if (!lifetime.signal.aborted && !current.signal.aborted) {
        toasts.error(error instanceof Error ? error.message : 'Could not drag the file.')
      }
    })
  }, { ...options, capture: true })

  return { destroy() {
    lifetime.abort()
    gesture?.abort()
  } }
}
