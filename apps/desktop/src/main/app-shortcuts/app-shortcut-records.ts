import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { z } from 'zod'
import { isSameAppShortcutTarget, type AppShortcutTarget, type AppShortcutView } from '@solus/contracts/app-shortcuts'
import { type AppDesktopGrant, type AppDesktopPermission } from '@solus/contracts/app-desktop'
import { appShortcutId } from './launcher-files'

const boundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export type AppWindowBounds = z.infer<typeof boundsSchema>

export const LAUNCHER_FORMAT = 1

const shortcutSchema = z.object({
  host: z.string(),
  appId: z.string(),
  name: z.string(),
  launcherPath: z.string(),
  iconKey: z.string().default(''),
  launcherFormat: z.number().int().default(1),
})
export type AppShortcutRecord = z.infer<typeof shortcutSchema>

export function appShortcutView({ host, appId, name, iconKey, launcherFormat }: AppShortcutRecord): AppShortcutView {
  return { host, appId, name, iconKey, isOutdated: launcherFormat < LAUNCHER_FORMAT }
}

const grantSchema = z.enum(['granted', 'denied']).optional()

const grantsSchema = z.object({
  host: z.string(),
  appId: z.string(),
  name: z.string(),
  grants: z.object({
    menuBar: grantSchema,
    shortcuts: grantSchema,
    floating: grantSchema,
    startAtLogin: grantSchema,
    microphone: grantSchema,
    camera: grantSchema,
    systemAudio: grantSchema,
    clipboardRead: grantSchema,
  } satisfies Record<AppDesktopPermission, typeof grantSchema>),
})
export type AppGrantsRecord = z.infer<typeof grantsSchema>

const fileSchema = z.object({
  version: z.literal(1),
  shortcuts: z.array(shortcutSchema),
  windowBounds: z.record(z.string(), boundsSchema),
  permissions: z.array(grantsSchema).default([]),
  loginItemForApps: z.boolean().default(false),
})
type AppShortcutFile = z.infer<typeof fileSchema>

export class AppShortcutRecords {
  private file: AppShortcutFile

  constructor(private readonly path: string) {
    this.file = this.read()
  }

  private read(): AppShortcutFile {
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.path, 'utf-8')))
      if (parsed.success) return parsed.data
    } catch {}
    return { version: 1, shortcuts: [], windowBounds: {}, permissions: [], loginItemForApps: false }
  }

  private write(): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const staging = `${this.path}.staging`
    writeFileSync(staging, JSON.stringify(this.file, null, 2), { mode: 0o600 })
    renameSync(staging, this.path)
  }

  list(): readonly AppShortcutRecord[] {
    return this.file.shortcuts
  }

  find(target: AppShortcutTarget): AppShortcutRecord | null {
    return this.file.shortcuts.find((shortcut) => isSameAppShortcutTarget(shortcut, target)) ?? null
  }

  save(record: AppShortcutRecord): void {
    this.file.shortcuts = [...this.file.shortcuts.filter((shortcut) => !isSameAppShortcutTarget(shortcut, record)), record]
    this.write()
  }

  remove(target: AppShortcutTarget): void {
    this.file.shortcuts = this.file.shortcuts.filter((shortcut) => !isSameAppShortcutTarget(shortcut, target))
    this.write()
  }

  windowBounds(target: AppShortcutTarget): AppWindowBounds | null {
    return this.file.windowBounds[appShortcutId(target)] ?? null
  }

  saveWindowBounds(target: AppShortcutTarget, bounds: AppWindowBounds): void {
    this.file.windowBounds[appShortcutId(target)] = bounds
    this.write()
  }

  forgetWindowBounds(target: AppShortcutTarget): void {
    const key = appShortcutId(target)
    if (!(key in this.file.windowBounds)) return
    delete this.file.windowBounds[key]
    this.write()
  }

  grantsList(): readonly AppGrantsRecord[] {
    return this.file.permissions
  }

  grantOf(target: AppShortcutTarget, permission: AppDesktopPermission): AppDesktopGrant | null {
    return this.file.permissions.find((record) => isSameAppShortcutTarget(record, target))?.grants[permission] ?? null
  }

  setGrant(target: AppShortcutTarget, name: string, permission: AppDesktopPermission, grant: AppDesktopGrant | null): void {
    const before = this.file.permissions.find((record) => isSameAppShortcutTarget(record, target))
    const grants = { ...before?.grants }
    if (grant) grants[permission] = grant
    else delete grants[permission]
    const others = this.file.permissions.filter((record) => record !== before)
    const hasAnswers = Object.keys(grants).length > 0
    this.file.permissions = hasAnswers ? [...others, { host: target.host, appId: target.appId, name: name || before?.name || '', grants }] : others
    this.write()
  }

  forgetGrants(target: AppShortcutTarget): void {
    if (!this.file.permissions.some((record) => isSameAppShortcutTarget(record, target))) return
    this.file.permissions = this.file.permissions.filter((record) => !isSameAppShortcutTarget(record, target))
    this.write()
  }

  get loginItemForApps(): boolean {
    return this.file.loginItemForApps
  }

  set loginItemForApps(isOn: boolean) {
    if (this.file.loginItemForApps === isOn) return
    this.file.loginItemForApps = isOn
    this.write()
  }
}

export const APP_SHORTCUT_RECORDS_FILE = 'app-shortcut-records.json'

const SHARED_FILE = 'app-shortcuts.json'

export function openAppShortcutRecords(userDataDirectory: string): AppShortcutRecords {
  const path = join(userDataDirectory, APP_SHORTCUT_RECORDS_FILE)
  const sharedPath = join(userDataDirectory, SHARED_FILE)
  if (!existsSync(path) && holdsRecords(sharedPath)) {
    try {
      renameSync(sharedPath, path)
    } catch {}
  }
  return new AppShortcutRecords(path)
}

function holdsRecords(path: string): boolean {
  try {
    return fileSchema.safeParse(JSON.parse(readFileSync(path, 'utf-8'))).success
  } catch {
    return false
  }
}
