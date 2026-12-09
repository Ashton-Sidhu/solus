import { HOST_ID_ENV, HOST_ID_PATTERN, LINK_CODE_ENV, MACHINE_ADDRESS_ENV } from '@solus/contracts/uplink'

export interface BootLinkCode {
  code: string
  address: string | null
}

let bootLinkCode: BootLinkCode | null | undefined
let assignedHostId: string | null | undefined

export function readBootLinkCode(): BootLinkCode | null {
  if (bootLinkCode !== undefined) return bootLinkCode
  const code = process.env[LINK_CODE_ENV]?.trim()
  const address = process.env[MACHINE_ADDRESS_ENV]?.trim()
  delete process.env[LINK_CODE_ENV]
  delete process.env[MACHINE_ADDRESS_ENV]
  bootLinkCode = code ? { code, address: address || null } : null
  return bootLinkCode
}

export function readAssignedHostId(): string | null {
  if (assignedHostId !== undefined) return assignedHostId
  const hostId = process.env[HOST_ID_ENV]?.trim()
  delete process.env[HOST_ID_ENV]
  if (hostId && !HOST_ID_PATTERN.test(hostId)) throw new Error(`${HOST_ID_ENV} is not a host id.`)
  assignedHostId = hostId || null
  return assignedHostId
}

export function resetBootLinkCodeForTests(): void {
  bootLinkCode = undefined
  assignedHostId = undefined
}
