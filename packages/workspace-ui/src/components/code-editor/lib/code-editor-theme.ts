import { EditorView } from '@codemirror/view'

export type CodeEditorSize = 'document' | 'console' | 'field'

const MONO = 'var(--solus-font-mono, ui-monospace, monospace)'
const SANS = 'var(--solus-font-sans, ui-sans-serif, sans-serif)'

const sharedTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--solus-diff-selection-bg) !important' },
  '.cm-tooltip': {
    background: 'var(--solus-menu-bg)',
    border: '0',
    borderRadius: '0.875rem',
    boxShadow: 'var(--solus-menu-shadow)',
    color: 'var(--solus-text-primary)',
    overflow: 'hidden',
    animation: 'var(--animate-menu-pop-in)',
    zIndex: '10002',
  },
  '@media (prefers-reduced-motion: reduce)': {
    '.cm-tooltip': { animation: 'none' },
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    alignContent: 'start',
    boxSizing: 'border-box',
    display: 'grid',
    fontFamily: SANS,
    gridTemplateColumns: '[lead] auto [name] auto [qualifier] auto [meta] minmax(0, 1fr)',
    maxHeight: 'calc(8 * 1.875rem + 0.75rem)',
    maxWidth: 'min(32rem, 95vw)',
    minWidth: '17rem',
    padding: '0.375rem',
  },
  '.cm-tooltip-autocomplete > ul:hover::-webkit-scrollbar-thumb': {
    background: 'var(--solus-scroll-thumb)',
    backgroundClip: 'padding-box',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    alignItems: 'center',
    borderRadius: '0.5rem',
    color: 'var(--solus-text-secondary)',
    columnGap: '0',
    cursor: 'default',
    display: 'grid',
    gridColumn: '1 / -1',
    gridTemplateColumns: 'subgrid',
    height: '1.875rem',
    lineHeight: '1rem',
    padding: '0 0.625rem',
    whiteSpace: 'nowrap',
  },
  '@media (pointer: coarse)': {
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: 'calc(6 * 2.75rem + 0.75rem)' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { height: '2.75rem' },
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section, .cm-tooltip.cm-tooltip-autocomplete > ul::before, .cm-tooltip.cm-tooltip-autocomplete > ul::after': {
    gridColumn: '1 / -1',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li:hover': {
    background: 'var(--solus-menu-hover-ink)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'color-mix(in srgb, var(--solus-text-primary) 7%, transparent)',
    color: 'var(--solus-text-secondary)',
  },
  '.cm-tooltip-autocomplete li[aria-selected] .cm-completionDetail': {
    color: 'var(--solus-text-secondary)',
  },
  '.cm-tooltip-autocomplete': { marginLeft: '-1rem' },
  '.cm-tooltip-autocomplete:has(.cm-completionSwatch)': { marginLeft: '-2.5rem' },
  '.cm-tooltip-autocomplete:not(.cm-tooltip-above)': { marginTop: '0.25rem' },
  '.cm-tooltip-autocomplete.cm-tooltip-above': { marginTop: '-0.25rem' },
  '.cm-completionLabel': {
    fontFamily: MONO,
    fontSize: '0.78125rem',
    gridColumn: 'name',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.cm-completionMatchedText': {
    color: 'var(--solus-text-primary)',
    fontWeight: '500',
    textDecoration: 'none',
  },
  '.cm-completionDetail': {
    color: 'var(--solus-text-tertiary)',
    fontFamily: SANS,
    fontSize: 'var(--text-menu-meta)',
    fontStyle: 'normal',
    gridColumn: 'meta',
    marginLeft: '0',
    minWidth: '0',
    overflow: 'hidden',
    paddingLeft: '0.625rem',
    textOverflow: 'ellipsis',
  },
  '.cm-completionSwatch': {
    borderRadius: '0.21875rem',
    boxShadow: 'inset 0 0 0 1px color-mix(in oklch, var(--solus-text-primary) 14%, transparent)',
    gridColumn: 'lead',
    height: '0.75rem',
    margin: '0 0.6875rem 0 0.0625rem',
    width: '0.75rem',
  },
  '.cm-completionInfo': {
    borderRadius: '0.875rem',
    color: 'var(--solus-text-secondary)',
    fontFamily: SANS,
    fontSize: 'var(--text-menu)',
    lineHeight: '1.5',
    margin: '0 0.375rem',
    maxWidth: '20rem',
    padding: '0.5rem 0.75rem',
  },
  '.cm-tooltip.cm-tooltip-lint': { padding: '0.125rem' },
  '.cm-diagnostic': {
    borderRadius: '0.625rem',
    fontFamily: SANS,
    fontSize: 'var(--text-menu)',
    lineHeight: '1.5',
    padding: '0.375rem 0.625rem',
  },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--failure)' },
  '.cm-code-focus': { backgroundColor: 'color-mix(in oklch, var(--solus-accent) 9%, transparent)' },
  '.cm-code-changed': { backgroundColor: 'color-mix(in oklch, var(--warning) 7%, transparent)' },
  '.cm-code-hint': { paddingLeft: '1.25rem', fontFamily: SANS, fontSize: '12px', color: 'var(--solus-text-tertiary)' },
  '.cm-code-hint-quiet': { color: 'var(--solus-text-muted)' },
  '.cm-code-error': { textDecoration: 'underline wavy var(--destructive) 1px', textUnderlinePosition: 'under' },
  '.cm-code-problem-row': {
    padding: '0.375rem 1rem 0.5rem 0',
    backgroundColor: 'color-mix(in oklch, var(--warning) 7%, transparent)',
    fontFamily: SANS,
  },
  '.cm-code-problem': {
    display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem 0.625rem',
    padding: '0.5rem 0.75rem', borderRadius: '10px', fontSize: '13px', lineHeight: '1.125rem',
    backgroundColor: 'color-mix(in oklch, var(--destructive) 8%, transparent)', color: 'var(--destructive)',
  },
  '.cm-code-problem strong': { fontWeight: '600' },
  '.cm-code-fix': {
    border: '0', background: 'none', padding: '0', cursor: 'pointer', font: 'inherit', color: 'inherit',
    textDecoration: 'underline', textUnderlineOffset: '3px',
  },
  '.cm-code-fix:focus-visible': { outline: '2px solid var(--ring)', outlineOffset: '2px', borderRadius: '4px' },
})

const documentTheme = EditorView.theme({
  '&': { fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.75rem', overflow: 'auto' },
  '.cm-content': { padding: '0.875rem 0 1.125rem', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 1rem 0 0' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--solus-text-muted)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '3.5rem', padding: '0 1.25rem 0 0', fontSize: '12px', textAlign: 'right' },
})

const consoleTheme = EditorView.theme({
  '&': { fontSize: '0.8125rem' },
  '.cm-content': { padding: '0', fontFamily: MONO },
  '.cm-line': { padding: '0 0 0 0.5rem', lineHeight: '1.5rem' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--muted-foreground)',
    opacity: '0.5',
  },
  '.cm-lineNumbers .cm-gutterElement': { lineHeight: '1.5rem', minWidth: '1.25rem' },
  '.cm-scroller': { fontFamily: 'inherit', overflow: 'auto' },
})

const fieldTheme = EditorView.theme({
  '&': { fontSize: '12.5px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.375rem', maxHeight: '18rem', overflow: 'auto' },
  '.cm-content': { padding: '0.75rem 0 2.25rem', minHeight: '5.625rem', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 1rem 0 0' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--solus-text-muted)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '2.75rem', padding: '0 0.875rem 0 0', fontSize: '11px', textAlign: 'right' },
  '.cm-placeholder': { color: 'var(--solus-text-muted)' },
})

export const FIELD_CONTROLS_HEIGHT = 36

const SIZE_THEMES = {
  document: documentTheme,
  console: consoleTheme,
  field: [fieldTheme, EditorView.scrollMargins.of(() => ({ bottom: FIELD_CONTROLS_HEIGHT }))],
}

export function codeEditorTheme(size: CodeEditorSize) {
  return [sharedTheme, SIZE_THEMES[size]]
}
