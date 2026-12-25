import type { PolicyDocument } from '@solus/contracts/policy'
import { serviceIdSchema } from '@solus/contracts/services'

export function allowedServices(document: PolicyDocument): readonly string[] | null {
  return document.sessions?.limits?.services?.allowed ?? null
}

export function withAllowedServices(document: PolicyDocument, allowed: readonly string[] | null): PolicyDocument {
  const { services: _services, ...otherLimits } = document.sessions?.limits ?? {}
  const limits = allowed ? { ...otherLimits, services: { allowed: [...allowed] } } : otherLimits
  const { limits: _limits, ...otherSessions } = document.sessions ?? {}
  const sessions = Object.keys(limits).length > 0 ? { ...otherSessions, limits } : otherSessions
  const { sessions: _sessions, ...otherFields } = document
  return Object.keys(sessions).length > 0 ? { ...otherFields, sessions } : otherFields
}

export type ServiceIdsRead = { ok: true; ids: string[] } | { ok: false; invalid: string }

export function readServiceIds(text: string): ServiceIdsRead {
  const ids = [...new Set(text.split(/[\s,]+/).filter(Boolean))]
  const invalid = ids.find((id) => !serviceIdSchema.safeParse(id).success)
  return invalid === undefined ? { ok: true, ids } : { ok: false, invalid }
}
