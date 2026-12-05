import type { MenuItemConstructorOptions } from 'electron'
import {
  APP_DESKTOP_PERMISSIONS,
  appDesktopPermissionLabel,
  type AppDesktopPermission,
  type AppDesktopPermissionState,
  type DesktopOs,
} from '@solus/contracts/app-desktop'

export interface AppMenuModel {
  os: DesktopOs
  name: string
  permissions: Record<AppDesktopPermission, AppDesktopPermissionState>
  shortcuts: readonly string[]
  hasMenuBarItem: boolean
  hasPopover: boolean
  menuBarTitle: string | null
  hasShortcut: boolean
  open(): void
  showPopover(): void
  reload(): void
  setGranted(permission: AppDesktopPermission, isGranted: boolean): void
  removeShortcut(): void
  quit(): void
}

function permissionItems(model: AppMenuModel): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = APP_DESKTOP_PERMISSIONS
    .filter((permission) => model.permissions[permission] !== 'unavailable')
    .map((permission) => {
      const isGranted = model.permissions[permission] === 'granted'
      return {
        label: appDesktopPermissionLabel(permission, model.os),
        type: 'checkbox',
        checked: isGranted,
        click: () => model.setGranted(permission, !isGranted),
      }
    })
  if (model.shortcuts.length === 0) return items
  return [
    ...items,
    { type: 'separator' },
    { label: 'Shortcuts in use', enabled: false },
    ...model.shortcuts.map((accelerator): MenuItemConstructorOptions => ({ label: accelerator, enabled: false })),
  ]
}

function removeMenuBarLabel(os: DesktopOs): string {
  return os === 'darwin' ? 'Remove from menu bar' : 'Remove from system tray'
}

export function appWindowMenuTemplate(model: AppMenuModel): MenuItemConstructorOptions[] {
  const appItems: MenuItemConstructorOptions[] = [
    { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: model.reload },
    { label: 'Permissions', submenu: permissionItems(model) },
  ]
  if (model.hasMenuBarItem) appItems.push({ label: removeMenuBarLabel(model.os), click: () => model.setGranted('menuBar', false) })
  if (model.hasShortcut) appItems.push({ type: 'separator' }, { label: `Remove ${model.name} shortcut…`, click: model.removeShortcut })
  appItems.push(
    { type: 'separator' },
    { label: 'Close Window', accelerator: 'CmdOrCtrl+W', role: 'close' },
    { label: `Quit ${model.name}`, click: model.quit },
  )
  const appMenu: MenuItemConstructorOptions = { label: model.name, submenu: appItems }
  if (model.os !== 'darwin') return [appMenu, { role: 'editMenu' }]
  return [{ role: 'appMenu' }, appMenu, { role: 'editMenu' }, { role: 'windowMenu' }]
}

export function appTrayMenuTemplate(model: AppMenuModel): MenuItemConstructorOptions[] {
  const popover: MenuItemConstructorOptions[] = model.hasPopover && model.os === 'linux' ? [{ label: `Show ${model.name} Popover`, click: model.showPopover }] : []
  const title: MenuItemConstructorOptions[] = model.menuBarTitle && model.os !== 'darwin' ? [{ label: model.menuBarTitle, enabled: false }, { type: 'separator' }] : []
  return [
    ...title,
    ...popover,
    { label: `Open ${model.name}`, click: model.open },
    { label: 'Reload', click: model.reload },
    { label: 'Permissions', submenu: permissionItems(model) },
    { label: removeMenuBarLabel(model.os), click: () => model.setGranted('menuBar', false) },
    { type: 'separator' },
    { label: `Quit ${model.name}`, click: model.quit },
  ]
}
