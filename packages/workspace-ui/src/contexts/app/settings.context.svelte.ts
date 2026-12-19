
import { z } from 'zod'
import { createAppContext } from './create-app-context'
import { setAnalyticsEnabled } from '../../lib/analytics'
import { clampZoomFactor, stepZoomFactor, ZOOM_FACTOR_DEFAULT } from '@solus/contracts/zoom'
import {
  effectiveFontFamily,
  FONT_OVERRIDE_KEYS,
  FONT_PREFERENCE_KEYS,
  isFontPreset,
  PERSONAL_SETTING_KEYS,
  type DeviceSettings,
  type ExecutionPreferences,
  type FontPreferenceKey,
  type PersonalSettingKey,
  type PersonalSettings,
} from '@solus/contracts/settings'
import {
  NOTIFICATION_MUTED_MAX,
  type NotificationAlert,
  type NotificationChannel,
  type NotificationGroup,
  type NotificationSettings,
} from '@solus/contracts/notifications'
import { PersonalSettingsStore, type PersonalChange } from './personal-settings.store.svelte'
import {
  DEVICE_LAYOUT_KEYS,
  DEVICE_SETTING_KEYS,
  DEVICE_LAYOUT_KEY,
  DeviceSettingsStore,
  storedJson,
  type DeviceLayout,
  type DeviceLayoutKey,
} from './device-settings.store.svelte'
import {
  applyConversationWidth,
  applyFontSmoothing,
  applyTheme,
  applyZoomFactor,
  FONT_DISPLAY,
  isPaintedSizeKey,
  PERSONAL_DISPLAY,
  type PaintedSizeKey,
} from './settings-display'
import { applyThemeCss } from './theme-css'


export { TAB_GROUP_MODES } from '@solus/contracts/settings'
export type {
  DocumentFontFamily,
  FontFamilyPreference,
  PromptFontFamily,
  RateLimitBehavior,
  TabGroupMode,
  ThemeMode,
} from '@solus/contracts/settings'
export type { ProjectLocation, ProjectPanelSectionId } from './device-settings.store.svelte'

const storedSharedLayoutSchema = storedJson(z.object({
  zoomFactor: z.number().optional(),
  sidebarPlacesHiddenOnDevice: z.array(z.string()).catch([]),
}))

export type SettingsFields = PersonalSettings & DeviceSettings & DeviceLayout

// eslint-disable-next-line typescript/no-unsafe-declaration-merging -- the constructor defines every key before anything reads it
export interface SettingsContext extends Readonly<SettingsFields> {}

export class SettingsContext {
  readonly personal: PersonalSettingsStore
  readonly device: DeviceSettingsStore
  private _systemIsDark = $state(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true)

  constructor(storage: Storage = localStorage) {
    this.device = new DeviceSettingsStore(storage)
    this.personal = new PersonalSettingsStore(storage)
    for (const key of PERSONAL_SETTING_KEYS) {
      const fontKey = FONT_PREFERENCE_KEYS.find((candidate) => candidate === key)
      Object.defineProperty(this, key, {
        get: fontKey ? () => this.fontFamilyOf(fontKey) : () => this.personal.values[key],
        enumerable: true,
      })
    }
    for (const key of DEVICE_SETTING_KEYS) Object.defineProperty(this, key, { get: () => this.device.values[key], enumerable: true })
    for (const key of DEVICE_LAYOUT_KEYS) Object.defineProperty(this, key, { get: () => this.device.layout[key], enumerable: true })

    this.paintTheme()
    for (const key of FONT_PREFERENCE_KEYS) this.paintFont(key)
    for (const key of PERSONAL_SETTING_KEYS) if (isPaintedSizeKey(key)) this.paintSize(key)
    applyConversationWidth(this.personal.values.conversationWidth)
    applyThemeCss(this.personal.values.themeCss)
    applyFontSmoothing(this.device.values.fontSmoothing)
    applyZoomFactor(this.device.layout.zoomFactor)
    this.personal.onChange((change) => this.repaint(change))

    globalThis.window?.addEventListener?.('storage', (e: StorageEvent) => {
      if (e.key !== DEVICE_LAYOUT_KEY) return
      const parsed = storedSharedLayoutSchema.safeParse(e.newValue ?? '{}')
      if (!parsed.success) return
      const { sidebarPlacesHiddenOnDevice, zoomFactor } = parsed.data
      const hidden = this.device.layout.sidebarPlacesHiddenOnDevice
      if (hidden.length !== sidebarPlacesHiddenOnDevice.length || hidden.some((id, index) => id !== sidebarPlacesHiddenOnDevice[index])) {
        this.device.layout.sidebarPlacesHiddenOnDevice = sidebarPlacesHiddenOnDevice
      }
      if (zoomFactor === undefined) return
      const next = clampZoomFactor(zoomFactor)
      if (next === this.device.layout.zoomFactor) return
      this.device.layout.zoomFactor = next
      applyZoomFactor(next)
    })
  }

  get isDark(): boolean {
    const themeMode = this.personal.values.themeMode
    return themeMode === 'dark' || (themeMode === 'system' && this._systemIsDark)
  }

  get executionPreferences(): ExecutionPreferences {
    return this.personal.executionPreferences
  }


  setPersonal<K extends Exclude<PersonalSettingKey, FontPreferenceKey>>(key: K, value: PersonalSettings[K]): boolean {
    return this.personal.set(key, value)
  }

  setDevice<K extends 'voiceModeEnabled' | 'rawAudio' | 'autoSendVoiceTranscripts' | 'vadSilenceMs' | 'defaultEditor' | 'fallbackTerminal' | 'fontSmoothing'>(key: K, value: DeviceSettings[K]): void {
    this.device.set(key, value)
    if (key === 'fontSmoothing') applyFontSmoothing(this.device.values.fontSmoothing)
  }

  setLayout<K extends DeviceLayoutKey>(key: K, value: DeviceLayout[K]): boolean {
    const isSaved = this.device.setLayout(key, value)
    if (key === 'zoomFactor') applyZoomFactor(this.device.layout.zoomFactor)
    return isSaved
  }

  setFont(key: FontPreferenceKey, family: string): void {
    if (isFontPreset(key, family)) {
      this.device.set(FONT_OVERRIDE_KEYS[key], null)
      this.personal.set(key, family)
      this.paintFont(key)
      return
    }
    this.device.set(FONT_OVERRIDE_KEYS[key], family)
    this.paintFont(key)
  }

  useSyncedFont(key: FontPreferenceKey): void {
    this.device.set(FONT_OVERRIDE_KEYS[key], null)
    this.paintFont(key)
  }

  syncedFontOf(key: FontPreferenceKey): string {
    return this.personal.values[key]
  }

  fontOverrideOf(key: FontPreferenceKey): string | null {
    return this.device.values[FONT_OVERRIDE_KEYS[key]]
  }

  setClientAnalyticsEnabled(enabled: boolean): void {
    this.device.set('clientAnalyticsEnabled', enabled)
    setAnalyticsEnabled(enabled)
  }

  setNotificationChannel(channel: NotificationChannel, enabled: boolean): void {
    this.setNotifications((next) => { next.channels[channel] = enabled })
  }

  setNotificationLevel(group: NotificationGroup, level: NotificationAlert): void {
    this.setNotifications((next) => { next.levels[group] = level })
  }

  setNotificationMuted(subjectKey: string, muted: boolean): void {
    this.setNotifications((next) => {
      next.muted = next.muted.filter((key) => key !== subjectKey)
      if (muted) next.muted = [...next.muted, subjectKey].slice(-NOTIFICATION_MUTED_MAX)
    })
  }

  private setNotifications(change: (next: NotificationSettings) => void): void {
    const next = $state.snapshot(this.personal.values.notifications)
    change(next)
    this.personal.set('notifications', next)
  }

  zoomIn(): void {
    this.setZoomFactor(stepZoomFactor(this.device.layout.zoomFactor, 1))
  }

  zoomOut(): void {
    this.setZoomFactor(stepZoomFactor(this.device.layout.zoomFactor, -1))
  }

  resetZoom(): void {
    this.setZoomFactor(ZOOM_FACTOR_DEFAULT)
  }

  setZoomFactor(factor: number): void {
    this.setLayout('zoomFactor', factor)
  }

  setSystemTheme(isDark: boolean): void {
    this._systemIsDark = isDark
    if (this.personal.values.themeMode === 'system') this.paintTheme()
  }


  private paintTheme(): void {
    const isDark = this.isDark
    applyTheme(isDark, this.personal.values.colorTheme[isDark ? 'dark' : 'light'])
  }

  private fontFamilyOf(key: FontPreferenceKey): string {
    return effectiveFontFamily(key, this.personal.values, this.device.values).family
  }

  private paintFont(key: FontPreferenceKey): void {
    FONT_DISPLAY[key](this.fontFamilyOf(key))
  }

  private paintSize(key: PaintedSizeKey): void {
    const paint: (value: number) => void = PERSONAL_DISPLAY[key]
    paint(this.personal.values[key])
  }

  private repaint(change: PersonalChange): void {
    const keys = [...Object.keys(change.set), ...change.reset]
    if (keys.includes('themeMode') || keys.includes('colorTheme')) this.paintTheme()
    for (const key of keys) {
      if (key === 'conversationWidth') applyConversationWidth(this.personal.values.conversationWidth)
      if (key === 'themeCss') applyThemeCss(this.personal.values.themeCss)
      const fontKey = FONT_PREFERENCE_KEYS.find((candidate) => candidate === key)
      if (fontKey) this.paintFont(fontKey)
      if (isPaintedSizeKey(key)) this.paintSize(key)
    }
  }
}

export const spacing = {
  contentWidth: 960,
  containerRadius: 20,
  containerPadding: 12,
  tabHeight: 32,
  inputMinHeight: 44,
  inputMaxHeight: 160,
  conversationMaxHeight: 380,
  pillRadius: 9999,
  circleSize: 36,
  circleGap: 8,
} as const

export const [getSettingsContext, setSettingsContext] = createAppContext<SettingsContext>('settings')
