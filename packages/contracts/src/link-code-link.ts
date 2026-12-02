import { isOrganizationTicket, parseLinkCode, type HostRegistrationRequest } from './uplink'

/**
 * The link that opens the desktop app on its link page with a link code
 * (one-page-onboarding decision 12): `solus://link?code=<ticket>@<account host>`.
 * Any website can open a `solus://` link, and a link code is a credential, so the
 * app only names the account and asks; nothing links until the person confirms.
 */
const LINK_CODE_LINK = /^solus:\/\/link\?code=([^&#]{1,1024})$/
/** A ticket is the token that Solus Cloud mints: no spaces, quotes, or separators. */
const TICKET = /^[A-Za-z0-9_-]{8,256}$/

export function linkCodeLinkOf(code: string): string {
  return `solus://link?code=${encodeURIComponent(code)}`
}

/**
 * The registration a link names, or null for anything else. The code must name its
 * account plane (`ticket@host`): a bare ticket would fall back to a default origin that
 * the page which made the link may not have meant.
 */
export function parseLinkCodeLink(value: string): HostRegistrationRequest | null {
  const match = LINK_CODE_LINK.exec(value.trim())
  if (!match) return null
  let code: string
  try {
    code = decodeURIComponent(match[1])
  } catch {
    return null
  }
  if (!code.includes('@')) return null
  try {
    const request = parseLinkCode(code, 'https://invalid.invalid')
    // WHY: the desktop app is a personal computer always; an organization code never links it.
    return TICKET.test(request.ticket) && !isOrganizationTicket(request.ticket) ? request : null
  } catch {
    return null
  }
}
