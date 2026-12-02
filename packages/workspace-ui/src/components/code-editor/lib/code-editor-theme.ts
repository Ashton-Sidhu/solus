import { EditorView } from '@codemirror/view'

/**
 * The look of the shared code editor, from Solus tokens so light and dark
 * both read. CodeMirror owns this DOM, so the tokens are read directly
 * instead of through Tailwind.
 *
 * Three sizes: `document` is a file the reader works in (Config, a source
 * file); `console` is a short input beside other controls (the Insights
 * query, an operation's request); `field` is the code of a form field
 * (`EditorField`), three lines at least, then it scrolls after about twelve.
 */
export type CodeEditorSize = 'document' | 'console' | 'field'

const MONO = 'var(--solus-font-mono, ui-monospace, monospace)'
const SANS = 'var(--solus-font-sans, ui-sans-serif, sans-serif)'

/** What both sizes share: the panels the editor floats, the marks, and the selection. */
const sharedTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--solus-diff-selection-bg) !important' },
  // Every panel the editor floats — completion, hover docs, diagnostics — is
  // the app's menu surface, composed from the same tokens as `menu-surface`
  // in index.css rather than a second popover language.
  '.cm-tooltip': {
    background: 'var(--solus-menu-bg)',
    border: '0',
    borderRadius: '0.875rem',
    boxShadow: 'var(--solus-menu-shadow)',
    color: 'var(--solus-text-primary)',
    overflow: 'hidden',
    animation: 'var(--animate-menu-pop-in)',
    // Drawn outside the editor, at the layer of the app's menus.
    zIndex: '10002',
  },
  '@media (prefers-reduced-motion: reduce)': {
    '.cm-tooltip': { animation: 'none' },
  },
  // The completion list (the design: Paper, "Settings · Code field",
  // "Completion menu"). Every rule is written at the depth of CodeMirror's
  // base theme (`.cm-tooltip.cm-tooltip-autocomplete > ul`): at less, its
  // `padding: 0` and `padding: 1px 3px` win, and the rows run to the edge.
  //
  // The list is a grid and each row a subgrid of it, so the parts of a row
  // sit in lanes that line up down the list: the lead (a swatch, or an owner's
  // icon), the name, a qualifier (an owner's, such as the SQL table), and the
  // detail, which takes the rest and ends in an ellipsis. A lane no row uses
  // has no width. The space between lanes is each part's own, because a gap
  // would also open beside an empty lane.
  //
  // It shows whole rows only: 8 rows of 30px and the list's 6px padding.
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    alignContent: 'start',
    // The height below counts the padding.
    boxSizing: 'border-box',
    display: 'grid',
    fontFamily: SANS,
    gridTemplateColumns: '[lead] auto [name] auto [qualifier] auto [meta] minmax(0, 1fr)',
    maxHeight: 'calc(8 * 1.875rem + 0.75rem)',
    maxWidth: 'min(32rem, 95vw)',
    minWidth: '17rem',
    padding: '0.375rem',
  },
  // A bounded list reveals the standard thumb on hover, as the app's other
  // bounded lists do.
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
    // CodeMirror sets only `overflow-x: hidden`, so without `nowrap` a long
    // name wraps.
    whiteSpace: 'nowrap',
  },
  // A finger needs 44px; the list still ends on a whole row.
  '@media (pointer: coarse)': {
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: 'calc(6 * 2.75rem + 0.75rem)' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { height: '2.75rem' },
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section, .cm-tooltip.cm-tooltip-autocomplete > ul::before, .cm-tooltip.cm-tooltip-autocomplete > ul::after': {
    gridColumn: '1 / -1',
  },
  // The ink of the app's menu rows on hover; the keyboard row takes the wash
  // of the prompt's completion menu, and its detail steps up a level. No
  // accent fill: in a list of colors the accent belongs to the swatches.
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
  // The list sits 4px from the line, as a dropdown sits from its trigger.
  //
  // CodeMirror sets the list's left edge at the start of the text it
  // completes. The list moves left by its padding, the row inset, and the
  // lead lane with its gap, so the names sit under the typed text: 6 + 10
  // without a lead, and 6 + 10 + 14 + 10 with a swatch. An owner with its own
  // lead sets its own shift (SqlEditor).
  '.cm-tooltip-autocomplete': { marginLeft: '-1rem' },
  '.cm-tooltip-autocomplete:has(.cm-completionSwatch)': { marginLeft: '-2.5rem' },
  '.cm-tooltip-autocomplete:not(.cm-tooltip-above)': { marginTop: '0.25rem' },
  '.cm-tooltip-autocomplete.cm-tooltip-above': { marginTop: '-0.25rem' },
  // Mono at 12.5px, the size of the field's code: a larger name reads as a
  // second voice.
  '.cm-completionLabel': {
    fontFamily: MONO,
    fontSize: '0.78125rem',
    gridColumn: 'name',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  // What the reader typed, carried through the name: weight and ink rather
  // than colour, so a long list stays quiet.
  '.cm-completionMatchedText': {
    color: 'var(--solus-text-primary)',
    fontWeight: '500',
    textDecoration: 'none',
  },
  // Sans, because the detail is prose about the row rather than something to
  // be typed. A long detail ends in an ellipsis rather than widening the list.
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
  // The color a completion names (completion-swatch.ts): 12px in a 14px lane.
  // The ring keeps a color that matches the menu, or a clear one, visible.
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
  // The owner's marks (code-marks.ts).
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
  '.cm-content': { padding: '0.625rem 0 0.75rem', minHeight: '5.5rem', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 1rem 0 0' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--solus-text-muted)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '2.75rem', padding: '0 0.875rem 0 0', fontSize: '11px', textAlign: 'right' },
  '.cm-placeholder': { color: 'var(--solus-text-muted)' },
})

const SIZE_THEMES = { document: documentTheme, console: consoleTheme, field: fieldTheme }

export function codeEditorTheme(size: CodeEditorSize) {
  return [sharedTheme, SIZE_THEMES[size]]
}
