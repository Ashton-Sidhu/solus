import type { ExecutionPreferences } from '@solus/contracts/settings'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { getSessionRecord } from '../../data/sessions/session-records'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'

export interface SessionSettings {
  organizationId: string
  preferences: ExecutionPreferences | undefined
}

const sessions = new Map<string, SessionSettings>()

export function recordSessionSettings(sessionId: string, settings: SessionSettings): void {
  sessions.set(sessionId, settings)
}

export function sessionSettings(sessionId: string | undefined): SessionSettings | undefined {
  return sessionId ? sessions.get(sessionId) : undefined
}

export async function inheritedOrganizationOf(
  sessionId: string,
  recordOrganizationId: string,
  originSessionId: string | null | undefined,
): Promise<string> {
  if (recordOrganizationId !== LOCAL_ORGANIZATION_ID) return recordOrganizationId
  const own = sessionSettings(sessionId)?.organizationId
  if (own && own !== LOCAL_ORGANIZATION_ID) return own
  const seen = new Set<string>()
  for (let origin = originSessionId; origin && !seen.has(origin);) {
    seen.add(origin)
    const record = await getSessionRecord(ANY_ORGANIZATION, origin)
    if (!record) return sessionSettings(origin)?.organizationId ?? LOCAL_ORGANIZATION_ID
    if (record.organizationId !== LOCAL_ORGANIZATION_ID) return record.organizationId
    const live = sessionSettings(origin)?.organizationId
    if (live && live !== LOCAL_ORGANIZATION_ID) return live
    origin = record.parentSessionId
  }
  return LOCAL_ORGANIZATION_ID
}

const parentLinks = new Map<string, string | null>()

export async function parentSessionIdOf(sessionId: string): Promise<string | null | undefined> {
  if (parentLinks.has(sessionId)) return parentLinks.get(sessionId)
  const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  if (record) parentLinks.set(sessionId, record.parentSessionId)
  return record?.parentSessionId
}

export function resetSessionSettingsForTests(): void {
  sessions.clear()
}
