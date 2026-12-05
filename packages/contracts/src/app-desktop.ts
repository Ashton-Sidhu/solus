import { z } from 'zod'
import type { AppShortcutTarget } from './app-shortcuts'


export const APP_DESKTOP_PERMISSIONS = [
  'menuBar',
  'shortcuts',
  'floating',
  'startAtLogin',
  'microphone',
  'camera',
  'systemAudio',
  'clipboardRead',
  'notifications',
] as const
export type AppDesktopPermission = (typeof APP_DESKTOP_PERMISSIONS)[number]
export const appDesktopPermissionSchema = z.enum(APP_DESKTOP_PERMISSIONS)

export type AppDesktopGrant = 'granted' | 'denied'
export type AppDesktopPermissionState = AppDesktopGrant | 'prompt' | 'unavailable'

export type DesktopOs = 'darwin' | 'win32' | 'linux'

export function appDesktopPermissionLabel(permission: AppDesktopPermission, os: DesktopOs): string {
  switch (permission) {
    case 'menuBar': return os === 'darwin' ? 'Menu bar item' : 'Tray icon'
    case 'shortcuts': return 'Keyboard shortcuts'
    case 'floating': return 'Keep above other windows'
    case 'startAtLogin': return 'Start at login'
    case 'microphone': return 'Microphone'
    case 'camera': return 'Camera'
    case 'systemAudio': return 'System audio'
    case 'clipboardRead': return 'Read the clipboard'
    case 'notifications': return 'Notifications'
  }
}

export interface AppPermissionsView extends AppShortcutTarget {
  name: string
  permissions: Record<AppDesktopPermission, AppDesktopPermissionState>
}

export interface AppPermissionChange extends AppShortcutTarget {
  permission: AppDesktopPermission
  state: AppDesktopGrant | 'prompt'
}


export const APP_MENU_BAR_TITLE_MAX = 24
export const APP_BADGE_MAX = 99_999
export const APP_SHORTCUTS_MAX = 8

const routeSchema = z.string().max(2048).regex(/^#/, 'A route is a place in the app after "#", such as "#/reports/42".')

const nameArguments = z.object({ name: appDesktopPermissionSchema })

export const appDesktopCallSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('permission'), args: nameArguments }),
  z.object({ operation: z.literal('request-permission'), args: nameArguments }),
  z.object({ operation: z.literal('menu-bar-title'), args: z.object({ text: z.string().max(APP_MENU_BAR_TITLE_MAX, `A menu-bar title is at most ${APP_MENU_BAR_TITLE_MAX} characters.`).nullable() }) }),
  z.object({ operation: z.literal('shortcut-register'), args: z.object({ accelerator: z.string().min(1).max(100) }) }),
  z.object({ operation: z.literal('shortcut-unregister'), args: z.object({ id: z.string().min(1).max(100) }) }),
  z.object({ operation: z.literal('floating'), args: z.object({ on: z.boolean() }) }),
  z.object({ operation: z.literal('window'), args: z.object({ action: z.enum(['show', 'hide', 'focus', 'toggle']) }) }),
  z.object({ operation: z.literal('badge'), args: z.object({ count: z.number().int().min(0).max(APP_BADGE_MAX, `A badge is a whole number from 0 to ${APP_BADGE_MAX}.`).nullable() }) }),
  z.object({ operation: z.literal('notify'), args: z.object({ title: z.string().min(1).max(200), body: z.string().max(1000).default(''), route: routeSchema.nullable().default(null) }) }),
  z.object({ operation: z.literal('clipboard-read'), args: z.object({}) }),
  z.object({ operation: z.literal('system-audio'), args: z.object({}) }),
])
export type AppDesktopCall = z.infer<typeof appDesktopCallSchema>
export type AppDesktopOperation = AppDesktopCall['operation']

export const APP_DESKTOP_OPERATIONS = [
  'permission',
  'request-permission',
  'menu-bar-title',
  'shortcut-register',
  'shortcut-unregister',
  'floating',
  'window',
  'badge',
  'notify',
  'clipboard-read',
  'system-audio',
] as const satisfies readonly AppDesktopOperation[]

export type AppDesktopFailure =
  | { code: 'DesktopUnavailable'; message: string }
  | { code: 'DesktopPermissionDenied'; message: string; permission: AppDesktopPermission }
  | { code: 'ShortcutTaken'; message: string; accelerator: string }
  | { code: 'DesktopInvalidInput'; message: string }
  | { code: 'SystemAudioBlocked'; message: string }

export type AppDesktopValue = string | number | boolean | null | AppDesktopValue[] | { [key: string]: AppDesktopValue }

export type AppDesktopResult = { ok: true; value: AppDesktopValue } | { ok: false; failure: AppDesktopFailure }

export function desktopUnavailable(): AppDesktopFailure {
  return { code: 'DesktopUnavailable', message: 'This capability is not available here: the app is not open in its own window of the Solus desktop app.' }
}

export function desktopPermissionDenied(permission: AppDesktopPermission): AppDesktopFailure {
  return { code: 'DesktopPermissionDenied', permission, message: `The person did not allow "${appDesktopPermissionLabel(permission, 'darwin')}" for this app.` }
}

export function parseAppDesktopCall(operation: string, args: AppDesktopValue): { ok: true; call: AppDesktopCall } | { ok: false; failure: AppDesktopFailure } {
  const parsed = appDesktopCallSchema.safeParse({ operation, args: args ?? {} })
  if (parsed.success) return { ok: true, call: parsed.data }
  const issue = parsed.error.issues[0]
  const message = issue?.path[0] === 'operation' ? `${operation} is not a desktop capability.` : issue?.message ?? 'The input of the call is not valid.'
  return { ok: false, failure: { code: 'DesktopInvalidInput', message } }
}


export type AppDesktopEvent =
  | { event: 'desktop-shortcut'; detail: { id: string } }
  | { event: 'desktop-window'; detail: { type: 'focus' | 'blur' } }
  | { event: 'open-route'; detail: { route: string } }
