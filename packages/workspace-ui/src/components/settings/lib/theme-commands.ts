import { Paintbrush, Palette, SunMoon } from '@lucide/svelte'
import type { Via } from '@solus/contracts/analytics-events'
import type { ThemeMode } from '@solus/contracts/settings'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'
import { comboHint } from '../../../lib/keybindings/manifest'
import { useKeybinding } from '../../../lib/keybindings/use-keybinding.svelte'
import { toasts } from '../../../lib/toasts'
import type { Command } from '../../command-palette/lib/commands'
import { themePageRequest, type ThemePageSection } from './theme-page-request.svelte'
import { THEME_MODE_TILES } from './theme-preview'

interface ThemeShell {
  readonly settings: {
    readonly themeMode: ThemeMode
    setPersonal(key: 'themeMode', value: ThemeMode): boolean
  }
  readonly sessionWindows: { readonly focusedSessionId: string | null; revealMain(): void }
  showSettings(tab: SettingsTab, via: Via): void
}

export function cycleThemeMode({ settings }: Pick<ThemeShell, 'settings'>): void {
  const shown = THEME_MODE_TILES.findIndex(({ mode }) => mode === settings.themeMode)
  const next = THEME_MODE_TILES[(shown + 1) % THEME_MODE_TILES.length]
  settings.setPersonal('themeMode', next.mode)
  toasts.info(`Theme: ${next.label}`, { id: 'theme-mode' })
}

export function openThemeSection(shell: ThemeShell, section: ThemePageSection, via: Via): void {
  themePageRequest.section = section
  shell.showSettings('appearance', via)
  if (shell.sessionWindows.focusedSessionId) shell.sessionWindows.revealMain()
}

export function installThemeShortcuts(shell: ThemeShell): void {
  useKeybinding('global.cycle-theme', () => cycleThemeMode(shell))
  useKeybinding('global.theme-picker', () => openThemeSection(shell, 'picker', 'keybinding'))
  useKeybinding('global.theme-editor', () => openThemeSection(shell, 'editor', 'keybinding'))
}

export function themeCommands(shell: ThemeShell): Command[] {
  return [{
    id: 'cycle-theme',
    label: 'Switch theme',
    group: 'View',
    icon: SunMoon,
    hint: comboHint('global.cycle-theme'),
    keywords: ['theme', 'appearance', 'dark', 'light', 'system', 'mode'],
    run: () => cycleThemeMode(shell),
  }, {
    id: 'theme-picker',
    label: 'Choose color theme…',
    group: 'View',
    icon: Palette,
    hint: comboHint('global.theme-picker'),
    keywords: ['theme', 'color', 'palette', 'appearance'],
    run: () => openThemeSection(shell, 'picker', 'palette'),
  }, {
    id: 'theme-editor',
    label: 'Edit theme CSS',
    group: 'View',
    icon: Paintbrush,
    hint: comboHint('global.theme-editor'),
    keywords: ['theme', 'custom', 'css', 'editor', 'appearance'],
    run: () => openThemeSection(shell, 'editor', 'palette'),
  }]
}
