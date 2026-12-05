import { z } from 'zod'
import {
  BROWSER_DEFAULT_PROFILE_ID,
  BROWSER_DEFAULT_PROFILE_NAME,
  BROWSER_PROFILE_NAME_MAX,
  browserProfileIdFor,
  browserProfilePartition,
  isBrowserProfileId,
  type BrowserCookieImportRequest,
  type BrowserCookieImportResult,
  type BrowserProfile,
  type BrowserProfileSet,
} from '@solus/contracts/browser-types'
import { getDb, withTx } from '../db'
import { createLogger } from '../logger'
import { readCookieSource, resolveCookieSource } from './cookie-sources'
import { browserProfileHost } from './surface-driver'


const log = createLogger('browser', 'browser-profiles.ts')

function projectKey(projectRoot: string | undefined): string {
  return projectRoot ?? ''
}

function builtInProfile(): BrowserProfile {
  return { id: BROWSER_DEFAULT_PROFILE_ID, name: BROWSER_DEFAULT_PROFILE_NAME, createdAt: 0, builtIn: true }
}

const profileRowSchema = z.object({
  profile_id: z.string(),
  name: z.string(),
  created_at: z.number(),
  is_default: z.number(),
})

export function browserProfiles(ownerKey: string, projectRoot: string | undefined): BrowserProfileSet {
  const key = projectKey(projectRoot)
  const rows = profileRowSchema.array().parse(getDb()
    .prepare('SELECT profile_id, name, created_at, is_default FROM browser_profiles WHERE created_by = ? AND project_root = ? ORDER BY created_at, profile_id')
    .all(ownerKey, key))
  const profiles: BrowserProfile[] = [
    builtInProfile(),
    ...rows.map((row) => ({ id: row.profile_id, name: row.name, createdAt: row.created_at, builtIn: false })),
  ]
  const defaultProfileId = rows.find((row) => row.is_default === 1)?.profile_id ?? BROWSER_DEFAULT_PROFILE_ID
  const set: BrowserProfileSet = { profiles, defaultProfileId }
  if (projectRoot) set.projectRoot = projectRoot
  return set
}

export function browserProfileExists(ownerKey: string, projectRoot: string | undefined, profileId: string): boolean {
  if (profileId === BROWSER_DEFAULT_PROFILE_ID) return true
  return browserProfiles(ownerKey, projectRoot).profiles.some((profile) => profile.id === profileId)
}

export function profileForOpen(ownerKey: string | null, projectRoot: string | undefined, profileId: string | undefined): string {
  if (ownerKey === null) {
    if (profileId && profileId !== BROWSER_DEFAULT_PROFILE_ID) {
      throw new Error("The host's own work has no browser profiles; it opens pages in an unsaved jar.")
    }
    return BROWSER_DEFAULT_PROFILE_ID
  }
  if (!profileId) return browserProfiles(ownerKey, projectRoot).defaultProfileId
  if (!browserProfileExists(ownerKey, projectRoot, profileId)) {
    throw new Error(`No browser profile ${profileId} in this project.`)
  }
  return profileId
}

function validateName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ')
  if (!trimmed) throw new Error('A browser profile needs a name.')
  if (trimmed.length > BROWSER_PROFILE_NAME_MAX) {
    throw new Error(`A browser profile name may be at most ${BROWSER_PROFILE_NAME_MAX} characters.`)
  }
  return trimmed
}

export function createBrowserProfile(ownerKey: string, projectRoot: string | undefined, name: string): BrowserProfileSet {
  const key = projectKey(projectRoot)
  const label = validateName(name)
  const id = browserProfileIdFor(label)
  if (!id || !isBrowserProfileId(id)) {
    throw new Error(`"${label}" has no letters or digits to make a profile id from.`)
  }
  if (id === BROWSER_DEFAULT_PROFILE_ID) {
    throw new Error(`"${BROWSER_DEFAULT_PROFILE_NAME}" is the project's own profile and already exists.`)
  }
  const existing = getDb()
    .prepare('SELECT profile_id FROM browser_profiles WHERE created_by = ? AND project_root = ? AND profile_id = ?')
    .get(ownerKey, key, id)
  if (existing) throw new Error(`You already have a browser profile called "${label}" in this project.`)
  getDb()
    .prepare('INSERT INTO browser_profiles (created_by, project_root, profile_id, name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(ownerKey, key, id, label, Date.now())
  log.info('browser_profile_created', { profileId: id })
  return browserProfiles(ownerKey, projectRoot)
}

export function renameBrowserProfile(
  ownerKey: string,
  projectRoot: string | undefined,
  profileId: string,
  name: string,
): BrowserProfileSet {
  const key = projectKey(projectRoot)
  if (profileId === BROWSER_DEFAULT_PROFILE_ID) {
    throw new Error("The project's own browser profile cannot be renamed.")
  }
  const label = validateName(name)
  const changed = getDb()
    .prepare('UPDATE browser_profiles SET name = ? WHERE created_by = ? AND project_root = ? AND profile_id = ?')
    .run(label, ownerKey, key, profileId)
  if (changed.changes === 0) throw new Error(`No browser profile ${profileId} in this project.`)
  return browserProfiles(ownerKey, projectRoot)
}

export function deleteBrowserProfileRow(ownerKey: string, projectRoot: string | undefined, profileId: string): BrowserProfileSet {
  const key = projectKey(projectRoot)
  if (profileId === BROWSER_DEFAULT_PROFILE_ID) {
    throw new Error("The project's own browser profile cannot be deleted. Clear its data instead.")
  }
  const changed = getDb()
    .prepare('DELETE FROM browser_profiles WHERE created_by = ? AND project_root = ? AND profile_id = ?')
    .run(ownerKey, key, profileId)
  if (changed.changes === 0) throw new Error(`No browser profile ${profileId} in this project.`)
  log.info('browser_profile_deleted', { profileId })
  return browserProfiles(ownerKey, projectRoot)
}

export function setBrowserDefaultProfile(
  ownerKey: string,
  projectRoot: string | undefined,
  profileId: string,
): BrowserProfileSet {
  const key = projectKey(projectRoot)
  withTx(() => {
    const db = getDb()
    db.prepare('UPDATE browser_profiles SET is_default = 0 WHERE created_by = ? AND project_root = ? AND is_default = 1').run(ownerKey, key)
    if (profileId === BROWSER_DEFAULT_PROFILE_ID) return
    const changed = db
      .prepare('UPDATE browser_profiles SET is_default = 1 WHERE created_by = ? AND project_root = ? AND profile_id = ?')
      .run(ownerKey, key, profileId)
    if (changed.changes === 0) throw new Error(`No browser profile ${profileId} in this project.`)
  })
  return browserProfiles(ownerKey, projectRoot)
}

export async function importBrowserCookies(
  ownerKey: string,
  request: BrowserCookieImportRequest,
): Promise<BrowserCookieImportResult> {
  if (request.consent !== true) {
    throw new Error('Importing cookies needs the explicit consent flag: agents driving this profile act as you.')
  }
  const host = browserProfileHost()
  if (!host) throw new Error('This host holds no browser profiles, so there is nowhere to import cookies to.')
  if (!browserProfileExists(ownerKey, request.projectRoot, request.profileId)) {
    throw new Error(`No browser profile ${request.profileId} in this project.`)
  }
  const source = resolveCookieSource(request.sourceId)
  const { cookies, read, skipped } = await readCookieSource(source)
  const partition = browserProfilePartition(request.projectRoot, request.profileId, ownerKey)
  const { imported, failed } = await host.importCookies(partition, cookies)
  log.info('browser_cookies_imported', {
    profileId: request.profileId,
    browser: source.browser,
    read,
    imported,
    failed,
    expired: skipped.expired,
    partitioned: skipped.partitioned,
    container: skipped.container,
    encrypted: skipped.encrypted,
    unsupported: skipped.unsupported,
  })
  return { profileId: request.profileId, read, imported, skipped, failed }
}
