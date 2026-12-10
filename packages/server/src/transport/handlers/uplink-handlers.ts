import { isOrganizationTicket } from '@solus/contracts/uplink'
import type { HostSelfTest } from '@solus/contracts/host-connection'
import type { HostRegistrationRequest, UplinkStatus } from '@solus/contracts/uplink'
import type { HostAccountState } from '@solus/contracts/host-account'
import { account } from '../../host/account'
import type { AddressSharing } from '../../host/address-sharing'
import type { HostRegistrar } from '../../host/host-registration'
import { machineKind } from '../../host/machine-kind'
import type { SolusServer } from '../server'
import { registerAndLink, type UplinkLinkManager } from '../uplink/link'

export interface UplinkHandlerDeps {
  connectAccount: (accessToken: string | undefined) => Promise<HostAccountState>
  disconnectAccount: () => Promise<HostAccountState>
  addressSharing: Pick<AddressSharing, 'current' | 'set'>
  registrar: HostRegistrar
  manager: UplinkLinkManager
  prepareRoute: () => Promise<void>
  status: () => UplinkStatus
  selfTest: () => Promise<HostSelfTest>
  onBecameCloudMachine: () => void
}

export function registerUplinkHandlers(server: SolusServer, deps: UplinkHandlerDeps): void {
  server.register('uplinkStatus', () => deps.status())
  server.register('hostAccountGet', () => account.current())
  server.register('hostAccountConnect', ([request]) => deps.connectAccount(request?.accessToken?.trim() || undefined))
  server.register('hostAccountDisconnect', () => deps.disconnectAccount())
  server.register('hostAddressSharingGet', () => deps.addressSharing.current())
  server.register('hostAddressSharingSet', ([request]) => {
    if (machineKind() !== 'personal') throw new Error('Only a personal computer shares its address with an account.')
    return deps.addressSharing.set(request.shared === true)
  })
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
