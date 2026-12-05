import { app, desktopCapturer, dialog, session, shell, systemPreferences, type WebContents } from 'electron'
import { existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createLogger } from '@solus/server/logger'


const log = createLogger('main', 'mac-permissions')

const MICROPHONE_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const SCREEN_RECORDING_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

export type AppWindowPermissionRequest = (
  webContents: WebContents,
  permission: string,
  details: { isMainFrame: boolean; mediaTypes?: readonly string[] },
) => Promise<boolean> | null

export function handlePermissionRequests(appWindowRequest: AppWindowPermissionRequest | null): void {
  if (process.platform !== 'darwin' && !appWindowRequest) return
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined
    const forApp = appWindowRequest?.(webContents, permission, { isMainFrame: details.isMainFrame, mediaTypes })
    if (forApp) {
      forApp.then(callback, (err: Error) => {
        log.warn('app_permission_check_failed', { permission, error: err.message })
        callback(false)
      })
      return
    }
    const wantsAudio = permission === 'media' && mediaTypes?.includes('audio')
    if (process.platform !== 'darwin' || !wantsAudio) {
      callback(true)
      return
    }
    microphoneAccess().then(callback, (err: Error) => {
      log.warn('microphone_permission_check_failed', { error: err.message })
      callback(false)
    })
  })
}

async function microphoneAccess(): Promise<boolean> {
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (status === 'granted') return true
  if (status === 'not-determined') return systemPreferences.askForMediaAccess('microphone')
  await offerSettings({
    message: 'Turn on Microphone access for Solus.',
    detail: 'Voice input needs the microphone. In System Settings, turn on Solus under Privacy & Security > Microphone.',
    url: MICROPHONE_SETTINGS_URL,
  })
  return false
}

export async function ensureScreenCaptureAccess(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return true

  const askedFlag = join(app.getPath('userData'), 'screen-recording-requested')
  if (!existsSync(askedFlag)) {
    writeFileSync(askedFlag, '')
    try {
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    } catch (err) {
      log.warn('screen_permission_request_failed', { error: err instanceof Error ? err.message : String(err) })
    }
    return false
  }

  await offerSettings({
    message: 'Turn on Screen Recording for Solus.',
    detail: 'Screenshots need Screen Recording. In System Settings, turn on Solus under Privacy & Security > Screen & System Audio Recording, then quit and reopen Solus.',
    url: SCREEN_RECORDING_SETTINGS_URL,
  })
  return false
}

async function offerSettings(prompt: { message: string; detail: string; url: string }): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: prompt.message,
    detail: prompt.detail,
    buttons: ['Open System Settings', 'Not Now'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) await shell.openExternal(prompt.url)
}
