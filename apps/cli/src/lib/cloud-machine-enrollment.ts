import { DEFAULT_CLOUD_ORIGIN } from '@solus/contracts/cloud-address'
import { isOrganizationTicket, parseLinkCode, uplinkStatusSchema } from '@solus/contracts/uplink'
import { installCloudflared } from './cloudflared'
import { requireRunningServerUrl, withLocalRpc } from './local-rpc'
import { runtimePaths } from './runtime'

export interface CloudMachineEnrollment {
  dataDir: string
  code: string
  address?: string
  cloudUrl?: string
}

/** Enrolls a fresh standalone server using the code from organization settings. */
export async function enrollCloudMachine(options: CloudMachineEnrollment): Promise<string | undefined> {
  const origin = options.cloudUrl || process.env.SOLUS_CLOUD_URL || DEFAULT_CLOUD_ORIGIN
  const request = parseLinkCode(options.code, origin)
  if (!isOrganizationTicket(request.ticket)) throw new Error('An organization enrollment code is required.')
  if (options.address) request.address = options.address
  else await installCloudflared({ dataDir: options.dataDir })
  const serverUrl = requireRunningServerUrl(runtimePaths(options.dataDir))
  const status = uplinkStatusSchema.parse(await withLocalRpc(serverUrl, (call) => call('uplinkRegister', [request])))
  return status.link.linked ? undefined : status.link.error
}
