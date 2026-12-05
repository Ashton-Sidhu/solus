import { normalizeCheckCode } from '@solus/contracts/add-machine'
import type { AppSignInRequest } from '@solus/contracts/host-api'
import { parseAppSignInLink } from '@solus/contracts/outside-apps'
import { OUTSIDE_APP_ACCESS_LEVELS, type OutsideAppAccessLevel } from './outside-apps'


export interface AppSignInLinkTarget {
  hostId: string
  requestId: string
}

export type AppSignInInput =
  | { kind: 'code'; checkCode: string }
  | { kind: 'link'; target: AppSignInLinkTarget }
  | { kind: 'invalid' }

export function appSignInInput(value: string): AppSignInInput {
  const target = parseAppSignInLink(value.trim())
  if (target) return { kind: 'link', target }
  const checkCode = normalizeCheckCode(value)
  return checkCode ? { kind: 'code', checkCode } : { kind: 'invalid' }
}

export const APPROVE_APP_PARAM = 'approveApp'
export const APPROVE_APP_HOST_PARAM = 'host'

export function appSignInFromSearch(search: string): AppSignInLinkTarget | null {
  const params = new URLSearchParams(search)
  const requestId = params.get(APPROVE_APP_PARAM)
  const hostId = params.get(APPROVE_APP_HOST_PARAM)
  return requestId && hostId ? { hostId, requestId } : null
}

export function searchWithoutAppSignIn(search: string): string {
  const params = new URLSearchParams(search)
  params.delete(APPROVE_APP_PARAM)
  params.delete(APPROVE_APP_HOST_PARAM)
  const rest = params.toString()
  return rest ? `?${rest}` : ''
}

export const UNKNOWN_HOST_TEXT = 'This sign-in is for a host this device is not connected to.'

export function serverIdForAppSignIn(hostId: string, servers: readonly { id: string; installationId?: string }[]): string | null {
  return servers.find((server) => server.id === hostId || server.installationId === hostId)?.id ?? null
}

export function appSignInPlaceText(request: Pick<AppSignInRequest, 'redirectPlace' | 'onThisComputer'>): string {
  return request.onThisComputer
    ? `Access goes to ${request.redirectPlace} on the computer that opened the sign-in page.`
    : `Access goes to ${request.redirectPlace}.`
}

export function appSignInAccess(request: Pick<AppSignInRequest, 'access'>): OutsideAppAccessLevel {
  return OUTSIDE_APP_ACCESS_LEVELS.find((level) => level.access === request.access) ?? OUTSIDE_APP_ACCESS_LEVELS[0]
}

export function appSignInTimeLeft(expiresAt: number, now: number): string | null {
  const msLeft = expiresAt - now
  if (msLeft <= 0) return null
  const totalSeconds = Math.ceil(msLeft / 1000)
  const seconds = totalSeconds % 60
  return `Expires in ${Math.floor(totalSeconds / 60)}:${seconds.toString().padStart(2, '0')}`
}

export type AppSignInDecision = 'approve' | 'deny'

export function appSignInDoneText(appName: string, decision: AppSignInDecision): string {
  return decision === 'approve' ? `Approved. Go back to ${appName}.` : `Denied. ${appName} gets no access.`
}

export function appSignInErrorText(message: string, phase: 'read' | AppSignInDecision): string {
  if (/unknown method/i.test(message)) return 'This host cannot approve sign-ins in Solus. Use a pairing code on the sign-in page.'
  if (/expired/i.test(message)) return 'This sign-in expired. Start the sign-in in the app again.'
  if (/already|decided/i.test(message)) return 'This sign-in was already approved or denied.'
  if (/not allowed|forbidden|permission/i.test(message)) return 'You cannot approve app sign-ins on this host.'
  if (/not found|no sign-in|unknown|no such/i.test(message)) {
    return phase === 'read'
      ? 'No sign-in waits for this code. Check the code on the app\'s sign-in page.'
      : 'This sign-in no longer waits. Start the sign-in in the app again.'
  }
  const action = phase === 'read' ? 'read the sign-in' : phase === 'approve' ? 'approve the sign-in' : 'deny the sign-in'
  return `Could not ${action}: ${message}`
}
