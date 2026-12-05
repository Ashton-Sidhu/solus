import { z } from 'zod'
import {
  PERSONAL_SETTING_KEYS,
  executionPreferencesOf,
  knownPersonalSettings,
  type ExecutionPreferences,
  type HostPersonalSettings,
  type PersonalSettingKey,
  type PersonalSettingsDocument,
  type PersonalSettingsPatch,
  type PersonalSettingsPatchResult,
} from '@solus/contracts/settings'
import { MANAGED_SESSION_SETTING_KEYS } from '@solus/contracts/policy'
import { hostPolicies } from '../host/policy/host-policy-store'
import { LOCAL_ORGANIZATION_ID } from '../host/machine-kind'
import { createLogger } from '../logger'
import { requireActingScope } from '../connection-credentials/acting-scope'
import type { AccountReadRefusal } from '../connection-credentials/account-reads'
import { listPersonalDocuments, writePersonalDocument } from '../data/personal-documents/personal-documents'

const log = createLogger('SessionRuntime', 'person-settings.ts')


export const PERSONAL_SETTINGS_PULL_INTERVAL_MS = 5 * 60_000

const SCOPE = LOCAL_ORGANIZATION_ID

interface Copy {
  settings: PersonalSettingsDocument
  accountRevision: number | null
  updatedAt: number
}

export interface PersonSettingsAccount {
  userFor(personKey: string): string | null
  read(userId: string): Promise<Response | AccountReadRefusal>
}

const copies = new Map<string, Copy>()
const syncSwitches = new Map<string, boolean>()
const writes = new Map<string, Promise<void>>()
let account: PersonSettingsAccount | null = null
let now: () => number = Date.now


const sentSettingsSchema = z.looseObject({}).transform((sent) => sent as PersonalSettingsDocument)

const accountAnswerSchema = z.object({
  revision: z.number().int().positive().nullable(),
  settings: sentSettingsSchema,
})


const syncSwitchSchema = z.object({ syncSettings: z.boolean() })

const patchSchema = z.object({
  set: sentSettingsSchema.default({}),
  reset: z.array(z.string().max(200)).max(1_000).default([]),
})

function isPersonalSettingKey(key: string): key is PersonalSettingKey {
  return PERSONAL_SETTING_KEYS.some((known) => known === key)
}

export function usePersonSettingsAccount(next: PersonSettingsAccount | null): void {
  account = next
}

export async function loadPersonSettings(): Promise<void> {
  copies.clear()
  syncSwitches.clear()
  for (const row of await listPersonalDocuments(SCOPE, 'settings-sync')) {
    syncSwitches.set(row.personKey, readSyncSwitch(row.content))
  }
  for (const row of await listPersonalDocuments(SCOPE, 'settings')) {
    const { settings, ignored } = knownPersonalSettings(parseContent(row.content))
    if (ignored.length) log.info('person_settings_stored_keys_ignored', { keys: ignored })
    copies.set(row.personKey, { settings, accountRevision: row.accountRevision, updatedAt: row.updatedAt })
  }
}

function readSyncSwitch(content: string): boolean {
  try {
    const parsed = syncSwitchSchema.safeParse(JSON.parse(content))
    return parsed.success ? parsed.data.syncSettings : true
  } catch {
    return true
  }
}

function parseContent(content: string): PersonalSettingsDocument {
  try {
    const parsed = sentSettingsSchema.safeParse(JSON.parse(content))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

function actingPersonKey(): string {
  const { personKey } = requireActingScope("a person's settings")
  if (personKey === null) throw new Error('Only a person has settings.')
  return personKey
}

function snapshotOf(personKey: string): HostPersonalSettings {
  const copy = copies.get(personKey)
  return {
    settings: structuredClone(copy?.settings ?? {}),
    source: copy?.accountRevision != null ? 'account' : 'host',
    followsAccount: account?.userFor(personKey) != null,
    accountRevision: copy?.accountRevision ?? null,
    updatedAt: copy?.updatedAt ?? null,
    syncSettings: syncSwitches.get(personKey) ?? true,
  }
}

function store(personKey: string, copy: Copy): Promise<void> {
  copies.set(personKey, copy)
  const write = (writes.get(personKey) ?? Promise.resolve()).then(() => writePersonalDocument(SCOPE, {
    personKey,
    kind: 'settings',
    content: JSON.stringify(copy.settings),
    accountRevision: copy.accountRevision,
    updatedAt: copy.updatedAt,
  }))
  const settled = write.catch((error) => {
    log.error('person_settings_write_failed', { error: error instanceof Error ? error.message : String(error) })
  })
  writes.set(personKey, settled)
  void settled.then(() => { if (writes.get(personKey) === settled) writes.delete(personKey) })
  return write
}

export function actingPersonalSettings(): HostPersonalSettings {
  return snapshotOf(actingPersonKey())
}

export async function patchActingPersonalSettings(sent: PersonalSettingsPatch | undefined): Promise<PersonalSettingsPatchResult> {
  const personKey = actingPersonKey()
  const parsed = patchSchema.safeParse(sent ?? {})
  const change = parsed.success ? parsed.data : { set: {}, reset: [] }
  const { settings: set, ignored } = knownPersonalSettings(change.set)
  const reset = change.reset.filter(isPersonalSettingKey)
  ignored.push(...change.reset.filter((key) => !isPersonalSettingKey(key)))
  if (!parsed.success) ignored.push('(change)')
  const settings = structuredClone(copies.get(personKey)?.settings ?? {})
  for (const key of reset) delete settings[key]
  Object.assign(settings, set)
  await store(personKey, { settings, accountRevision: null, updatedAt: now() })
  if (ignored.length) log.info('person_settings_keys_ignored', { keys: [...new Set(ignored)].sort(), source: 'client' })
  return { settings: snapshotOf(personKey), ignored: [...new Set(ignored)].sort() }
}

export async function setActingSettingsSync(sent: boolean | undefined): Promise<HostPersonalSettings> {
  const personKey = actingPersonKey()
  const syncSettings = z.boolean().parse(sent)
  syncSwitches.set(personKey, syncSettings)
  await writePersonalDocument(SCOPE, {
    personKey,
    kind: 'settings-sync',
    content: JSON.stringify({ syncSettings }),
    accountRevision: null,
    updatedAt: now(),
  })
  log.info('person_settings_sync_changed', { syncSettings })
  return snapshotOf(personKey)
}

export async function pullActingPersonalSettings(): Promise<HostPersonalSettings> {
  const personKey = actingPersonKey()
  await pullPersonSettings(personKey)
  return snapshotOf(personKey)
}

export async function pullPersonSettings(personKey: string): Promise<void> {
  const userId = account?.userFor(personKey) ?? null
  if (!account || !userId) return
  const response = await account.read(userId)
  if (!(response instanceof Response)) {
    log.info('person_settings_pull_skipped', { reason: response.refused })
    return
  }
  if (!response.ok) {
    log.warn('person_settings_pull_refused', { status: response.status })
    return
  }
  const answer = accountAnswerSchema.safeParse(await response.json().catch(() => null))
  if (!answer.success) {
    log.warn('person_settings_pull_unreadable', {})
    return
  }
  if (answer.data.revision === null) return
  const { settings, ignored } = knownPersonalSettings(answer.data.settings)
  if (ignored.length) log.info('person_settings_keys_ignored', { keys: ignored, source: 'account' })
  const held = copies.get(personKey)
  if (held?.accountRevision === answer.data.revision && JSON.stringify(held.settings) === JSON.stringify(settings)) return
  log.info('person_settings_pulled', { revision: answer.data.revision })
  await store(personKey, { settings, accountRevision: answer.data.revision, updatedAt: now() })
}

export function startPersonSettingsPulls(alsoFor: () => string[], intervalMs = PERSONAL_SETTINGS_PULL_INTERVAL_MS): () => void {
  const sweep = () => {
    for (const personKey of new Set([...copies.keys(), ...alsoFor()])) {
      void pullPersonSettings(personKey).catch((error) => {
        log.info('person_settings_pull_failed', { error: error instanceof Error ? error.message : String(error) })
      })
    }
  }
  sweep()
  const timer = setInterval(sweep, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

export function actingPreferences(organizationId: string | null | undefined): ExecutionPreferences {
  const { personKey } = requireActingScope("a person's preferences")
  const own = personKey === null ? {} : executionPreferencesOf(copies.get(personKey)?.settings ?? {})
  return hostPolicies().forWork(organizationId ?? LOCAL_ORGANIZATION_ID).withLocks(own, MANAGED_SESSION_SETTING_KEYS)
}

export async function personSettingsWritten(): Promise<void> {
  await Promise.all(writes.values())
}

export function setPersonSettingsForTests(personKey: string, settings: PersonalSettingsDocument): void {
  copies.set(personKey, { settings: structuredClone(settings), accountRevision: null, updatedAt: now() })
}

export function resetPersonSettingsForTests(clock: () => number = Date.now): void {
  copies.clear()
  syncSwitches.clear()
  writes.clear()
  now = clock
}
