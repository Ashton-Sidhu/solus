
import type { AppCodeFontFamily, AppFontFamily } from '@solus/contracts/types'
import type { ColorThemeId, ConversationWidth, DocumentFontFamily, FontFamilyPreference, FontPreferenceKey, PersonalSettings, PromptFontFamily } from '@solus/contracts/settings'
import { DEFAULT_PERSONAL_SETTINGS } from '@solus/contracts/settings'
import { localApi } from '@solus/client-core/local-api'
import { applyAltitudeTheme } from '../../lib/altitude-theme'
import { customFamilyStack } from '../../lib/font-family'

const TOOLBAR_MATERIAL_ALPHA = 0.15

function toolbarTint(hex: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const painted = Number.parseInt(hex.slice(offset, offset + 2), 16)
    const beneath = (painted - 255 * TOOLBAR_MATERIAL_ALPHA) / (1 - TOOLBAR_MATERIAL_ALPHA)
    return Math.round(Math.min(255, Math.max(0, beneath)))
      .toString(16)
      .padStart(2, '0')
  })
  return `#${channels.join('')}`
}

export function applyTheme(isDark: boolean, colorTheme: ColorThemeId): void {
  const isWebShell = document.documentElement.classList.contains('solus-web')
  document.documentElement.dataset.colorTheme = colorTheme
  const altitude = applyAltitudeTheme(document.documentElement, colorTheme, isDark)
  const edgeColor = altitude?.canvas ?? (isDark ? '#262522' : '#fffffd')
  document.documentElement.classList.toggle('dark', isDark)
  document.documentElement.classList.toggle('light', !isDark)
  document.documentElement.style.setProperty('color-scheme', isDark ? 'dark' : 'light')
  if (isWebShell) {
    document.documentElement.style.setProperty('background-color', edgeColor)
    document.body?.style.setProperty('background-color', edgeColor)
  }

  const tint = toolbarTint(edgeColor)
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = tint
    meta.removeAttribute('media')
  }

  document
    .querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]')
    ?.setAttribute('content', isDark ? 'black-translucent' : 'default')
}

const BASE_FONT_SIZE = 16

export function applyFontSize(size: number): void {
  document.documentElement.style.setProperty('--solus-font-scale', String(size / BASE_FONT_SIZE))
}

export function applyZoomFactor(factor: number): void {
  localApi.setZoomFactor?.(factor)
}

export const IS_MAC_OS = /Macintosh|Mac OS X/.test(globalThis.navigator?.userAgent ?? '')

const DEFAULT_APP_FONT_FAMILY: AppFontFamily = 'system'







const INTER_TRACKING = '-0.0115em'
const INTER_FEATURES = "'kern' 1, 'liga' 1, 'calt' 1, 'cv02' 1, 'cv03' 1, 'cv04' 1, 'cv11' 1, 'ss01' 1"
export const APP_FONT_FAMILIES: { id: AppFontFamily; label: string; stack: string; weight: number; tracking?: string; features?: string }[] = [
  ...(IS_MAC_OS ? [{ id: 'sf-pro-text' as const, label: 'SF Pro Text', stack: "'SF Pro Text', -apple-system, BlinkMacSystemFont, system-ui, sans-serif", weight: 400 }] : []),
  { id: 'inter', label: 'Inter', stack: "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif", weight: 500, tracking: INTER_TRACKING, features: INTER_FEATURES },
  { id: 'dm-sans', label: 'DM Sans', stack: "'DM Sans', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif", weight: 500, tracking: INTER_TRACKING, features: INTER_FEATURES },
  { id: 'system', label: 'System', stack: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif", weight: 400 },
  { id: 'geist', label: 'Geist Sans', stack: "'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif", weight: 400 },
  { id: 'lora', label: 'Lora', stack: "'Lora', Georgia, 'Times New Roman', serif", weight: 400 },
  { id: 'sf-mono', label: 'SF Mono', stack: "'SF Mono', SFMono-Regular, ui-monospace, Menlo, monospace", weight: 400 },
]

function interfaceFontStack(fontFamily: FontFamilyPreference): string {
  const preset = APP_FONT_FAMILIES.find((option) => option.id === fontFamily)
  if (preset) return preset.stack
  const fallback = APP_FONT_FAMILIES.find((option) => option.id === DEFAULT_APP_FONT_FAMILY) ?? APP_FONT_FAMILIES[0]
  return customFamilyStack(fontFamily, fallback.stack)
}

export function applyFontFamily(fontFamily: FontFamilyPreference): void {
  const preset = APP_FONT_FAMILIES.find((option) => option.id === fontFamily)
  document.documentElement.style.setProperty('--solus-font-family', interfaceFontStack(fontFamily))
  const weight = preset?.weight ?? 400
  document.documentElement.style.setProperty('--solus-font-weight-body', String(weight))
  document.documentElement.style.setProperty('--solus-font-weight-secondary', String(weight))
  document.documentElement.style.setProperty('--solus-font-weight-user-content', String(weight))
  document.documentElement.style.setProperty('--solus-font-tracking', preset?.tracking ?? 'normal')
  document.documentElement.style.setProperty('--solus-font-features', preset?.features ?? 'normal')
}

export const APP_CODE_FONT_FAMILIES: { id: AppCodeFontFamily; label: string; stack: string }[] = [
  { id: 'sf-mono', label: 'SF Mono', stack: "'SF Mono', SFMono-Regular, ui-monospace, Menlo, monospace" },
  { id: 'geist-mono', label: 'Geist Mono', stack: "'Geist Mono', ui-monospace, SFMono-Regular, monospace" },
  { id: 'fira-code', label: 'Fira Code', stack: "'Fira Code', ui-monospace, SFMono-Regular, monospace" },
  { id: 'cascadia-code', label: 'Cascadia Code', stack: "'Cascadia Code', ui-monospace, SFMono-Regular, monospace" },
  { id: 'jetbrains-mono', label: 'JetBrains Mono', stack: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" },
  { id: 'system-mono', label: 'System Mono', stack: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace" },
]

export const DOCUMENT_FONT_FAMILIES: { id: DocumentFontFamily; label: string }[] = [
  { id: 'solus', label: 'Solus preset' },
  ...APP_FONT_FAMILIES.map(({ id, label }) => ({ id, label })),
]

const DEFAULT_DOCUMENT_FONT_SIZE = DEFAULT_PERSONAL_SETTINGS.documentFontSize

export function applyDocumentFontFamily(documentFontFamily: FontFamilyPreference): void {
  const stack = documentFontFamily === 'solus' ? null : interfaceFontStack(documentFontFamily)
  document.documentElement.style.setProperty(
    '--solus-document-font-family',
    stack ?? 'var(--solus-font-family)',
  )
}

export function applyDocumentFontSize(size: number): void {
  document.documentElement.style.setProperty(
    '--solus-document-font-scale',
    String(size / DEFAULT_DOCUMENT_FONT_SIZE),
  )
}

export const PROMPT_FONT_FAMILIES: { id: PromptFontFamily; label: string }[] = [
  { id: 'interface', label: 'Interface font' },
  ...APP_FONT_FAMILIES.map(({ id, label }) => ({ id, label })),
  ...APP_CODE_FONT_FAMILIES.filter((font) => font.id !== 'sf-mono').map(({ id, label }) => ({ id, label })),
]

const DEFAULT_PROMPT_FONT_SIZE = 13

export function applyPromptFontFamily(promptFontFamily: FontFamilyPreference): void {
  const preset =
    APP_FONT_FAMILIES.find((option) => option.id === promptFontFamily) ??
    APP_CODE_FONT_FAMILIES.find((option) => option.id === promptFontFamily)
  document.documentElement.style.setProperty(
    '--solus-prompt-font-family',
    promptFontFamily === 'interface'
      ? 'var(--solus-font-family)'
      : (preset?.stack ?? interfaceFontStack(promptFontFamily)),
  )
}

export function applyPromptFontSize(size: number): void {
  document.documentElement.style.setProperty('--solus-prompt-font-scale', String(size / DEFAULT_PROMPT_FONT_SIZE))
}

export function applyFontSmoothing(enabled: boolean): void {
  document.documentElement.style.setProperty('--solus-font-smoothing', enabled ? 'antialiased' : 'auto')
}

export function applyAssistantTextOpacity(percent: number): void {
  document.documentElement.style.setProperty('--solus-assistant-text-opacity', `${percent}%`)
}

export function applyConversationWidth(width: ConversationWidth): void {
  document.documentElement.dataset.conversationWidth = width
}

const DEFAULT_CODE_FONT_SIZE = 12
const DEFAULT_CODE_FONT_FAMILY: AppCodeFontFamily = 'jetbrains-mono'

export function applyCodeFontFamily(codeFontFamily: FontFamilyPreference): void {
  const preset = APP_CODE_FONT_FAMILIES.find((option) => option.id === codeFontFamily)
  const fallback = APP_CODE_FONT_FAMILIES.find((option) => option.id === DEFAULT_CODE_FONT_FAMILY) ?? APP_CODE_FONT_FAMILIES[0]
  document.documentElement.style.setProperty(
    '--solus-code-font-family',
    preset?.stack ?? customFamilyStack(codeFontFamily, fallback.stack),
  )
}

export function applyCodeFontSize(size: number): void {
  document.documentElement.style.setProperty('--solus-code-font-scale', String(size / DEFAULT_CODE_FONT_SIZE))
}

export const FONT_DISPLAY = {
  fontFamily: applyFontFamily,
  codeFontFamily: applyCodeFontFamily,
  documentFontFamily: applyDocumentFontFamily,
  promptFontFamily: applyPromptFontFamily,
} satisfies Record<FontPreferenceKey, (family: FontFamilyPreference) => void>

export type PaintedSizeKey = 'fontSize' | 'codeFontSize' | 'documentFontSize' | 'promptFontSize' | 'assistantTextOpacity'

export const PERSONAL_DISPLAY = {
  fontSize: applyFontSize,
  codeFontSize: applyCodeFontSize,
  documentFontSize: applyDocumentFontSize,
  promptFontSize: applyPromptFontSize,
  assistantTextOpacity: applyAssistantTextOpacity,
} satisfies { [K in PaintedSizeKey]: (value: PersonalSettings[K]) => void }

export function isPaintedSizeKey(key: string): key is PaintedSizeKey {
  return Object.hasOwn(PERSONAL_DISPLAY, key)
}
