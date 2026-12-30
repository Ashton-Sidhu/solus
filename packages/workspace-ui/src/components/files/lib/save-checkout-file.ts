import type { HostApi } from '@solus/client-core/host-api'
import { activeOrganizationId } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { IpcContext } from '@solus/contracts/types'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { missingFromArchive } from './file-tree-selection'
import { downloadWithFeedback, reportDownload } from '../../../lib/download-feedback'
import { requestInputFocus } from '../../../lib/inputFocus'
import { signedFileUrl, saveSignedUrl } from '../../../lib/signed-file-download'

export function canSaveCheckoutFile(serverId: string): boolean {
  const host = hosts.get(serverId)
  return host.supports('assetUrls') && host.me.may('host.use') && host.me.may('host.files.read')
}

export function canSaveCheckoutSelection(serverId: string): boolean {
  return canSaveCheckoutFile(serverId) && hosts.get(serverId).supports('projectFilesArchive')
}

/** Signs a URL and saves it, unless the host's connection or the organization changed while the host signed. */
async function saveFromHost<T extends { relativeUrl: string }>(serverId: string, sign: () => Promise<T>) {
  const origin = serverConnections.httpOriginFor(serverId)
  const connection = serverConnections.connectionFor(serverId)
  const organizationId = activeOrganizationId()
  if (!origin) throw new Error('The file host is disconnected.')
  const signed = await sign()
  if (serverConnections.connectionFor(serverId) !== connection ||
      serverConnections.httpOriginFor(serverId) !== origin ||
      activeOrganizationId() !== organizationId || !canSaveCheckoutFile(serverId)) {
    throw new Error('The file host changed connection. Try again.')
  }
  return { signed, outcome: await saveSignedUrl(signedFileUrl(signed.relativeUrl, origin).href) }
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
  await downloadWithFeedback(hostPathBaseName(input.path), async () => (await saveFromHost(input.serverId,
    () => input.api.assetCreateUrl(input.ctx, { path: input.path, cwd: input.cwd, download: true }))).outcome)
}

/** Saves several files, or a folder, as one zip archive that the host builds while it sends it. */
export async function saveCheckoutSelection(input: {
  serverId: string
  api: Pick<HostApi, 'projectFilesArchive'>
  ctx: IpcContext
  paths: string[]
  cwd?: string
}): Promise<void> {
  if (!canSaveCheckoutSelection(input.serverId)) return
  requestInputFocus()
  await reportDownload('Preparing files…', async () => {
    const { signed, outcome } = await saveFromHost(input.serverId,
      () => input.api.projectFilesArchive(input.ctx, { paths: input.paths, cwd: input.cwd }))
    return { outcome, name: signed.name, missing: missingFromArchive(signed) }
  })
}
