





import { ALTITUDE_THEME_IDS } from './altitude-themes'

export const THEME_CSS_MAX_LENGTH = 20_000

const LOADS_BY_NAME = /image-set\(|\bsrc\(/i
const URL_NOT_LOCAL = /url\((?![ \t\n\f\r]*["']?(?:data:|#))/i

export function themeCssValueLoadsFile(value: string): boolean {
  return value.includes('\\') || LOADS_BY_NAME.test(value) || URL_NOT_LOCAL.test(value)
}

export function themeCssLoadsFiles(css: string): boolean {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return /@import/i.test(code) || LOADS_BY_NAME.test(code) || URL_NOT_LOCAL.test(code)
}

export const THEME_COLOR_TOKENS = [
  { token: '--solus-edge-bg', colors: 'window edge behind the panes' },
  { token: '--solus-container-bg', colors: 'pane surface: conversation, cards, page background' },
  { token: '--solus-container-border', colors: 'pane borders and hairlines' },
  { token: '--solus-sidebar-bg', colors: 'session sidebar and project panel' },
  { token: '--solus-surface-primary', colors: 'raised surface' },
  { token: '--solus-surface-secondary', colors: 'second raised surface' },
  { token: '--solus-surface-active', colors: 'selected row' },
  { token: '--solus-text-primary', colors: 'body text' },
  { token: '--solus-text-secondary', colors: 'secondary text' },
  { token: '--solus-text-tertiary', colors: 'quiet text and icons' },
  { token: '--solus-text-muted', colors: 'faintest text' },
  { token: '--solus-accent', colors: 'accent: links, primary buttons, focus' },
  { token: '--solus-accent-soft', colors: 'accent wash' },
  { token: '--solus-text-on-accent', colors: 'text on the accent' },
  { token: '--solus-input-bg', colors: 'input background' },
  { token: '--solus-input-border', colors: 'input border' },
  { token: '--solus-input-focus-border', colors: 'focused input border' },
  { token: '--solus-user-bubble', colors: 'user message bubble' },
  { token: '--solus-user-bubble-text', colors: 'user message text' },
  { token: '--solus-tool-bg', colors: 'tool call card' },
  { token: '--solus-tool-border', colors: 'tool call card border' },
  { token: '--solus-popover-bg', colors: 'popovers' },
  { token: '--solus-popover-border', colors: 'popover border' },
  { token: '--solus-menu-bg', colors: 'menus' },
  { token: '--solus-code-bg', colors: 'code blocks' },
  { token: '--solus-syntax-comment', colors: 'code comments' },
  { token: '--solus-syntax-keyword', colors: 'code keywords' },
  { token: '--solus-syntax-string', colors: 'code strings' },
  { token: '--solus-syntax-function', colors: 'code function names' },
  { token: '--solus-scroll-thumb', colors: 'scrollbar thumb' },
  { token: '--solus-send-bg', colors: 'send button' },
  { token: '--solus-stop-bg', colors: 'stop button and destructive actions' },
  { token: '--solus-status-running', colors: 'running status' },
  { token: '--solus-status-complete', colors: 'done status' },
  { token: '--solus-status-error', colors: 'error status' },
  { token: '--solus-diff-added-bg', colors: 'added diff lines' },
  { token: '--solus-diff-removed-bg', colors: 'removed diff lines' },
] as const

export const THEME_CSS_HOOKS = [
  { slot: 'workspace', styles: 'the window behind every pane' },
  { slot: 'session-sidebar', styles: 'session sidebar' },
  { slot: 'session-row', styles: 'one row of the session sidebar' },
  { slot: 'project-panel', styles: 'project panel' },
  { slot: 'conversation', styles: 'conversation pane, behind the transcript' },
  { slot: 'transcript', styles: 'transcript scroller' },
  { slot: 'transcript-turn', styles: 'one turn of the transcript' },
  { slot: 'user-message', styles: 'user message bubble' },
  { slot: 'assistant-message', styles: 'agent reply text' },
  { slot: 'tool-call', styles: 'one tool call' },
  { slot: 'code-block', styles: 'code block' },
  { slot: 'composer', styles: 'the input bar where the person types' },
  { slot: 'diff-panel', styles: 'diff panel' },
  { slot: 'settings-page', styles: 'Settings' },
  { slot: 'command-palette', styles: 'command palette' },
  { slot: 'button', styles: 'button' },
  { slot: 'input-wrap', styles: 'text input' },
  { slot: 'switch', styles: 'switch' },
  { slot: 'select-trigger', styles: 'select' },
  { slot: 'tabs-trigger', styles: 'tab of a tab list' },
  { slot: 'dropdown-menu-content', styles: 'menu' },
  { slot: 'context-menu-content', styles: 'context menu' },
  { slot: 'popover-content', styles: 'popover' },
  { slot: 'tooltip-content', styles: 'tooltip' },
] as const

export const THEME_GUIDE = [
  'Theme CSS restyles Solus itself on desktop and web. The phone app does not use it.',
  'Write it with solus_theme_update. `css` replaces the whole CSS, and an empty string removes it. `appearance` is system, light, or dark. `colorTheme` names the color theme of each appearance as { light, dark }. Theme CSS applies on top of the color theme.',
  `Choose each color theme from solus, kyoto, ${ALTITUDE_THEME_IDS.join(', ')}.`,
  '',
  'Colors: prefer setting color tokens to writing rules. Set them on `:root` for both appearances, or on `.light` or `.dark` for one.',
  ...THEME_COLOR_TOKENS.map((entry) => `- ${entry.token}: ${entry.colors}`),
  '',
  `Rules apply after the app's styles. themeCss holds ${THEME_CSS_MAX_LENGTH} characters.`,
  'It cannot load files: no @import, no image-set(), and url() only with data: or #id. Embed an image as a data: address and keep it near 10 KB.',
  "The app's own rules can be more specific, and some surfaces set their color inline. If a rule has no effect, add !important.",
  'Native scrollbars take ::-webkit-scrollbar and ::-webkit-scrollbar-thumb.',
  '',
  'Stable selectors (other class names change between releases; do not use them):',
  ...THEME_CSS_HOOKS.map((hook) => `- [data-slot="${hook.slot}"]: ${hook.styles}`),
  '',
  'You cannot see the result. Make small changes, then ask the person how it looks.',
  'To undo, set css to an empty string. The person can also clear it in Settings > Appearance.',
].join('\n')
