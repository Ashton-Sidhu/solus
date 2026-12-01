import { activeOrganizationId } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { HostMediaRequest } from '../../../lib/host-media-url.svelte'
import { signedFileUrl, startSignedFileDownload } from '../../../lib/signed-file-download'
import { downloadBlob } from '../../work/lib/work-export'

export async function downloadHostVideo(request: HostMediaRequest, name?: string): Promise<void> {
  const { serverId, ctx, path, assetId } = request
  const origin = serverConnections.httpOriginFor(serverId)
  const connection = serverConnections.connectionFor(serverId)
  const organizationId = activeOrganizationId()
  if (!origin) throw new Error('The video host is disconnected.')

  const source = assetId ? { assetId } : { path }
  const { relativeUrl, isVideoDownload } = await serverConnections.apiFor(serverId).assetCreateUrl(ctx, {
    ...source, name, videoDownload: true,
  })
  const isSameHost = () => serverConnections.connectionFor(serverId) === connection &&
    serverConnections.httpOriginFor(serverId) === origin && activeOrganizationId() === organizationId
  const connectionChanged = 'The video host changed connection. Try again.'
  if (!isSameHost()) throw new Error(connectionChanged)

  const url = signedFileUrl(relativeUrl, origin)
  if (isVideoDownload) {
    await startSignedFileDownload(url)
    return
  }

  // An older host returns an inline URL. Save its bytes with the original name.
  const response = await fetch(url, { credentials: 'omit', redirect: 'error' })
  if (response.status !== 200) throw new Error('The host could not send this video.')
  const video = await response.blob()
  if (!isSameHost()) throw new Error(connectionChanged)
  downloadBlob(name || hostPathBaseName(path ?? assetId ?? 'video'), video)
}
