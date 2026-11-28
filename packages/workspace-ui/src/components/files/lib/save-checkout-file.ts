import type { HostApi } from '@solus/client-core/host-api'
import { activeOrganizationId } from '@solus/client-core/host-catalog'
import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import type { IpcContext } from '@solus/contracts/types'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { signedFileUrl } from '../../../lib/signed-file-download'
import { toasts } from '../../../lib/toasts'

export function canSaveCheckoutFile(serverId: string): boolean {
  const host = hosts.get(serverId)
  return host.supports('assetUrls') && host.me.may('host.use') && host.me.may('host.files.read')
}

export async function saveCheckoutFile(input: {
  serverId: string
  api: Pick<HostApi, 'assetCreateUrl'>
  ctx: IpcContext
  path: string
  cwd?: string
}): Promise<void> {
  if (!canSaveCheckoutFile(input.serverId)) return
  requestInputFocus()
  try {
    const origin = serverConnections.httpOriginFor(input.serverId)
    const connection = serverConnections.connectionFor(input.serverId)
    const organizationId = activeOrganizationId()
    if (!origin) throw new Error('The file host is disconnected.')
    const { relativeUrl } = await input.api.assetCreateUrl(input.ctx, {
      path: input.path, cwd: input.cwd, download: true,
    })
    if (serverConnections.connectionFor(input.serverId) !== connection ||
        serverConnections.httpOriginFor(input.serverId) !== origin ||
        activeOrganizationId() !== organizationId || !canSaveCheckoutFile(input.serverId)) {
      throw new Error('The file host changed connection. Try again.')
    }
    const url = signedFileUrl(relativeUrl, origin)
    if (localApi.downloadHostAsset) {
      if (!await localApi.downloadHostAsset(url.href)) throw new Error('The desktop could not start the download.')
      return
    }
    // The host sets Content-Disposition. The browser streams the download to disk.
    const link = document.createElement('a')
    link.href = url.href
    link.download = ''
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.referrerPolicy = 'no-referrer'
    document.body.append(link)
    link.click()
    link.remove()
    toasts.success('Download started')
  } catch (error) {
    toasts.error('Could not save file', { description: error instanceof Error ? error.message : undefined })
  }
}
