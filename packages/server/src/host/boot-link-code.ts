import { LINK_CODE_ENV, MACHINE_ADDRESS_ENV } from '@solus/contracts/uplink'

export interface BootLinkCode {
  code: string
  address: string | null
}

let bootLinkCode: BootLinkCode | null | undefined

export function readBootLinkCode(): BootLinkCode | null {
  if (bootLinkCode !== undefined) return bootLinkCode
  const code = process.env[LINK_CODE_ENV]?.trim()
  const address = process.env[MACHINE_ADDRESS_ENV]?.trim()
  delete process.env[LINK_CODE_ENV]
  delete process.env[MACHINE_ADDRESS_ENV]
  bootLinkCode = code ? { code, address: address || null } : null
  return bootLinkCode
}

export function resetBootLinkCodeForTests(): void {
  bootLinkCode = undefined
}
