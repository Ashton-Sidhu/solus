import {
  APP_DESKTOP_PERMISSIONS,
  appDesktopPermissionLabel,
  type AppDesktopPermission,
  type AppPermissionsView,
  type DesktopOs,
} from '@solus/contracts/app-desktop'

export type AppPermissionChoice = 'granted' | 'denied' | 'prompt'

export const APP_PERMISSION_CHOICES: ReadonlyArray<{ value: AppPermissionChoice; label: string }> = [
  { value: 'prompt', label: 'Ask' },
  { value: 'granted', label: 'Allow' },
  { value: 'denied', label: 'Don\'t allow' },
]

export function desktopOsOf(platform: string | undefined): DesktopOs {
  return platform === 'win32' || platform === 'linux' ? platform : 'darwin'
}

export function appPermissionRows(app: AppPermissionsView, os: DesktopOs): { permission: AppDesktopPermission; label: string; choice: AppPermissionChoice }[] {
  return APP_DESKTOP_PERMISSIONS.flatMap((permission) => {
    const state = app.permissions[permission]
    return state === 'unavailable' ? [] : [{ permission, label: appDesktopPermissionLabel(permission, os), choice: state }]
  })
}

export function appPermissionsSummary(app: AppPermissionsView, os: DesktopOs): string {
  const allowed = appPermissionRows(app, os).filter((row) => row.choice === 'granted').map((row) => row.label)
  return allowed.length === 0 ? 'Nothing allowed' : allowed.join(', ')
}
