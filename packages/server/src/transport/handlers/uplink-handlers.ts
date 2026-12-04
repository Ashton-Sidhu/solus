import { isOrganizationTicket } from '@solus/contracts/uplink'
import type { HostSelfTest } from '@solus/contracts/host-connection'
import type { HostRegistrationRequest, UplinkStatus } from '@solus/contracts/uplink'
import type { HostRegistrar } from '../../host/host-registration'
import type { SolusServer } from '../server'
import { registerAndLink, type UplinkLinkManager } from '../uplink/link'

/** Local diagnostics and enrollment for organization cloud machines. */
export interface UplinkHandlerDeps {
  registrar: HostRegistrar
  manager: UplinkLinkManager
  prepareRoute: () => Promise<void>
  status: () => UplinkStatus
  selfTest: () => Promise<HostSelfTest>
  /**
   * This call made the server a cloud machine, and nobody owns it now: the connections that
   * it admitted as its owner before, the caller's included, must end after the answer went out.
   */
  onBecameCloudMachine: () => void
}

export function registerUplinkHandlers(server: SolusServer, deps: UplinkHandlerDeps): void {
  server.register('uplinkStatus', () => deps.status())
  server.register('hostSelfTest', () => deps.selfTest())
  server.register('uplinkRegister', async (args) => {
    const [request] = args
    if (!request?.ticket?.trim()) throw new Error('uplinkRegister requires an enrollment ticket')
    if (!request.directoryUrl?.trim()) throw new Error('uplinkRegister requires the directory origin')
    const registration: HostRegistrationRequest = { ticket: request.ticket.trim(), directoryUrl: request.directoryUrl.trim() }
    if (request.address?.trim()) registration.address = request.address.trim()
    if (!isOrganizationTicket(registration.ticket)) throw new Error('An organization enrollment code is required.')
    await registerAndLink(deps.registrar, deps.manager, registration, deps.prepareRoute)
    if (deps.registrar.current()?.organizationId) deps.onBecameCloudMachine()
    return deps.status()
  })
}
