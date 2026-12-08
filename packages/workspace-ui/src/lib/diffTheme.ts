export const MONO_FONT = 'var(--solus-code-font-family)'

export const DIFFS_THEME_CSS = `
  :host {
    /* Keep Pierre's color-mix base opaque, but do not paint it on the normal
       code surface below. The tree and code then reveal the same shared parent
       background while changed rows still get stable add/remove tints. */
    --diffs-bg: var(--solus-diff-surface) !important;
    --diffs-light-bg: var(--solus-diff-surface) !important;
    --diffs-dark-bg: var(--solus-diff-surface) !important;

    --diffs-fg-number-override: var(--solus-diff-gutter-text-vivid);
    --diffs-fg-number-addition-override: var(--solus-diff-added-text);
    --diffs-fg-number-deletion-override: var(--solus-diff-removed-text);

    --diffs-addition-color-override: var(--solus-diff-added-text-vivid);
    --diffs-bg-addition-override: var(--solus-diff-added-bg-vivid);
    --diffs-bg-addition-number-override: var(--solus-diff-added-number-vivid);
    --diffs-bg-addition-hover-override: var(--solus-diff-added-number-vivid);
    --diffs-bg-addition-emphasis-override: var(--solus-diff-added-emphasis-vivid);

    --diffs-deletion-color-override: var(--solus-diff-removed-text-vivid);
    --diffs-bg-deletion-override: var(--solus-diff-removed-bg-vivid);
    --diffs-bg-deletion-number-override: var(--solus-diff-removed-number-vivid);
    --diffs-bg-deletion-hover-override: var(--solus-diff-removed-number-vivid); 
    --diffs-bg-deletion-emphasis-override: var(--solus-diff-removed-emphasis-vivid);

    --diffs-bg-separator-override: var(--solus-diff-hunk-bg);

    --diffs-bg-context-override: transparent;
    --diffs-bg-hover-override: var(--solus-surface-hover);
    --diffs-bg-buffer-override: var(--solus-surface-hover);

    --diffs-bg-selection-override: var(--solus-diff-line-selection-bg);
    --diffs-bg-selection-number-override: var(--solus-diff-line-selection-bg);

    /* The editable-file tokenizer writes --diffs-editor-selection-bg via its
       own unlayered style tag, falling back to the (unset at :host)
       --diffs-line-bg whenever the active theme has no editor.selectionBackground
       (true for both github-*-default themes) — so the text-selection highlight
       renders fully transparent. Our unsafeCSS lives in the "unsafe" layer,
       which always loses to unlayered rules regardless of source order, so only
       !important can out-prioritize it here. */
    --diffs-editor-selection-bg: var(--solus-diff-selection-bg) !important;

    /* Same unlayered style tag as above. github-*-default ship no
       editor.lineHighlightBackground, so the library falls back to drawing a
       hard 1px box around the caret line. Solus marks that line with the wash
       below instead. */
    --diffs-editor-line-highlight-border: transparent !important;

    /* Same unlayered style tag as above. github-*-default ship a hardcoded
       GitHub blue editorCursor.foreground (#0969da / #2f81f7). Use the host
       OS accent colour for both the overlay caret and narrow-viewport caret. */
    --diffs-bg-caret-override: AccentColor !important;
    --diffs-bg-caret: AccentColor !important;

    --diffs-gap-inline: 1px;
    --diffs-gap-block: 8px;
    --diffs-gap-style: none;
  }
  /* The library paints its base on several nested wrappers. Keep those wrappers
     transparent so the pane remains the single surface layer. [data-line] is
     deliberately absent: it resolves --diffs-line-bg, which carries add/remove
     and selection tints. */
  :host,
  pre,
  code,
  [data-gutter],
  [data-content],
  [data-separator-wrapper] {
    background-color: transparent !important;
  }
  [data-separator] {
    background-color: var(--solus-diff-hunk-bg) !important;
  }
  /* Code text carries no tracking. The editor puts its caret and selection
     ranges at column x the canvas-measured width of "0", and canvas text
     measurement cannot see CSS letter-spacing, so any tracking at all walks the
     caret away from the glyph it sits on, one column at a time — a full
     character out by roughly column 50. index.css resets code and pre in the
     light DOM, but that reset stops at the shadow boundary while the app's
     body tracking (--solus-font-tracking) inherits straight through it. */
  :host,
  pre,
  code,
  [data-line],
  [data-content] {
    letter-spacing: normal !important;
  }
  /* Context rows otherwise repaint --diffs-bg over the item surface. That is
     visibly lighter in the light theme and double-composites the translucent
     container colour in dark mode. Only changed/selected/hovered rows should
     paint a fill of their own. */
  [data-line-type='context']:not([data-selected-line]):not([data-hovered]) {
    background-color: transparent !important;
  }
  /* Caret line in an editable file. The row and its line number are painted by
     different things: once the editor attaches, the row's fill moves to an
     ::after layer and the row itself goes transparent, while the number column
     keeps painting its own background. Selection and hover still win — both say
     more than "you are here". */
  [data-line][data-editor-active-line]:not([data-selected-line]):not([data-hovered])::after,
  [data-column-number][data-editor-active-line]:not([data-selected-line]):not([data-hovered]) {
    background-color: var(--solus-diff-active-line-bg) !important;
  }
  /* Pierre colours the active line number with its default modified blue. Keep
     it neutral primary ink unless the line is explicitly selected. */
  [data-column-number][data-editor-active-line]:not([data-selected-line]) {
    color: var(--solus-text-primary);
  }
  /* Annotation rows are layout space for comment cards, not diff lines. Pierre
     carries the anchor line's add/remove tint into these wrappers; blank it so
     only the card itself has a surface. */
  [data-line-annotation],
  [data-gutter-buffer='annotation'],
  [data-annotation-content],
  [data-annotation-slot] {
    background-color: transparent !important;
  }
  :host diffs-component pre {
    border-radius: 0 !important;
    margin: 0 !important;
    border: none !important;
    font-family: var(--solus-code-font-family) !important;
    font-size: inherit !important;
    line-height: inherit !important;
    font-feature-settings: 'liga' 0, 'calt' 0 !important;
    -webkit-font-smoothing: antialiased !important;
  }
  :host diffs-component code,
  :host diffs-component span {
    font-family: inherit !important;
  }
  [data-separator='metadata'] {
    color: var(--solus-diff-hunk-text);
    font-size: 0.9em;
    padding: 3px 0;
    letter-spacing: 0.01em;
  }
  /* Expandable gaps: "N unchanged lines" with up/down chevrons and, on gaps
     bigger than one expansion chunk, "Expand all". The library packs those
     controls into a gutter-width grid that drops the last one onto a second row,
     so — following its own CustomHunkSeparators example — the wrapper becomes a
     max-content row anchored at the gutter's right edge and pulled back over the
     number column. Height stays 32px: the virtualizer hard-codes that for this
     separator type, so changing it desyncs scroll positions.

     Additions-side wrappers stay hidden (the library's own rule); matching only
     the unified / deletions gutter keeps split view from drawing them twice. */
  [data-diff-type='single'] [data-gutter],
  [data-diff-type='split'] [data-deletions] [data-gutter] {
    [data-separator='line-info-basic'] [data-separator-wrapper] {
      display: flex;
      align-items: center;
      inset-inline: auto;
      left: 100%;
      width: max-content;
      margin-left: calc(-2ch - 4px);
      background: transparent;
      color: var(--solus-diff-hunk-text);
      font-size: 0.85em;
      letter-spacing: 0.01em;
    }
    [data-separator='line-info-basic'] [data-expand-button],
    [data-separator='line-info-basic'] [data-separator-content] {
      align-self: center;
      flex: none;
      min-width: 0;
      height: auto;
      padding: 0;
      border: none;
      background: transparent;
      color: inherit;
      grid-column: unset;
    }
    [data-separator='line-info-basic'] [data-separator-content] {
      padding-inline: 0.75ch;
    }
    [data-separator='line-info-basic'] [data-expand-button] {
      width: 2ch;
      justify-content: center;
      border-radius: 3px;
      transition: color 120ms ease, transform 120ms ease;
    }
    [data-separator='line-info-basic'] [data-expand-button] svg {
      width: 9px;
      height: 9px;
    }
    [data-separator='line-info-basic'] [data-expand-button]:hover,
    [data-separator='line-info-basic'] [data-separator-content]:hover {
      color: var(--solus-accent);
    }
    [data-separator='line-info-basic'] [data-expand-button]:active {
      transform: scale(0.9);
    }
    /* Shipped display:none for consumers to opt into. It only renders when the
       gap is larger than a single expansion chunk. */
    [data-separator='line-info-basic'] [data-expand-button][data-expand-all-button] {
      display: flex;
      width: auto;
      margin-left: 0.75ch;
      padding-inline: 0.5ch;
      font-size: 0.95em;
    }
  }
  [data-column-number] {
    padding-left: 1.5ch;
  }
  /* No hairline between the gutter and the code column — the design separates
     them with whitespace alone, so the only vertical strokes in the stream are
     the change rails below.
     A 3px rail at the leading edge of every changed line. The row wash is
     deliberately faint (see the -vivid tokens in index.css), so the rail — not
     the fill — is what makes added/removed scannable down the gutter. Drawn as
     an inset shadow rather than a border so it costs no layout width. The 1.5ch
     padding above keeps the line numbers clear of it. */
  [data-column-number][data-line-type='change-addition'] {
    box-shadow: inset 3px 0 0 0 var(--solus-diff-added-text-vivid);
  }
  [data-column-number][data-line-type='change-deletion'] {
    box-shadow: inset 3px 0 0 0 var(--solus-diff-removed-text-vivid);
  }
  [data-utility-button] {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background-color: var(--solus-accent);
    opacity: 0;
    transform: scale(0.8);
    transition: opacity 0.15s ease, transform 0.15s ease;
  }
  [data-column-number][data-hovered] [data-gutter-utility-slot] [data-utility-button],
  [data-utility-button]:hover {
    opacity: 1;
    transform: scale(1);
  }
  [data-utility-button]:active {
    transform: scale(0.92);
  }
  [data-utility-button] svg {
    width: 8px;
    height: 8px;
  }
  [data-gutter-utility-slot] {
    align-items: center;
    padding-right: 2px;
  }
  [data-diffs-header='default'] {
    min-height: 40px;
    height: 40px;
    padding-inline: 12px;
    background: var(--solus-diff-surface);
    translate: 0 -1px;
    box-shadow:
      inset 0 1px 0 0 var(--solus-diff-card-edge),
      inset 0 -1px 0 0 var(--hairline-strong);
    font-size: 0.75rem;
    transition: background-color 160ms ease;
  }
  [data-diffs-header='default']:not(:has(~ pre)) {
    box-shadow: inset 0 1px 0 0 var(--solus-diff-card-edge);
  }
  [data-diffs-header='default'][data-sticky] {
    z-index: 2;
    top: 9px;
  }
  [data-diffs-header='default']::before,
  [data-diffs-header='default']::after {
    content: '';
    position: absolute;
    top: 0;
    width: 9px;
    height: 9px;
    pointer-events: none;
  }
  [data-diffs-header='default']::before {
    left: -1px;
    background: radial-gradient(circle at 9px 9px, transparent 7.75px, var(--solus-diff-card-edge-solid) 8.25px, var(--solus-diff-card-edge-solid) 8.75px, var(--solus-container-bg) 9.25px);
  }
  [data-diffs-header='default']::after {
    right: -1px;
    background: radial-gradient(circle at 0 9px, transparent 7.75px, var(--solus-diff-card-edge-solid) 8.25px, var(--solus-diff-card-edge-solid) 8.75px, var(--solus-container-bg) 9.25px);
  }
  [data-diffs-header='default']:hover {
    background: linear-gradient(var(--solus-surface-hover), var(--solus-surface-hover)),
      var(--solus-diff-surface);
  }
  [data-header-content] {
    gap: 6px;
    min-width: 0;
    font-family: ${MONO_FONT};
  }
  /* @pierre/diffs wraps each slotted header element in a bare <div slot="...">.
     That wrapper is the flex item, and its default min-width: auto keeps it at
     the full path width — so on a narrow pane the path overflows
     [data-header-content] and paints over the stats and actions on the right
     instead of truncating. min-width: 0 lets it shrink; the stats side never
     shrinks, so the directory ellipsis absorbs the difference. */
  ::slotted([slot='header-prefix']) {
    min-width: 0;
  }
  /* The native title / rename chrome is replaced by a custom prefix rendered into
     the header-prefix slot (collapse chevron + file-type badge + dir/name split) —
     see DiffStream.buildHeaderPrefix. Hide the library's own title elements. */
  [data-header-content] [data-title],
  [data-header-content] [data-prev-name],
  [data-change-icon],
  [data-rename-icon] {
    display: none;
  }
  [data-diffs-header='default'] [data-metadata] {
    flex-shrink: 0;
    gap: 6px;
    font-family: ${MONO_FONT};
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  [data-diffs-header='default'] [data-deletions-count] {
    order: 1;
  }
  [data-diffs-header='default'] ::slotted([slot='header-metadata']) {
    order: 2;
    margin-left: 6px;
    font-family: var(--solus-font-family);
  }
  [data-additions-count],
  [data-deletions-count] {
    font-weight: 500;
    letter-spacing: 0;
    padding: 0;
    border-radius: 0;
    background: transparent;
    line-height: 1;
  }
  [data-additions-count] {
    color: var(--solus-diff-added-text-vivid);
  }
  [data-deletions-count] {
    color: var(--solus-diff-removed-text-vivid);
  }
  /* Moved blocks keep their syntax shape but recede to context strength. Only
     the character ranges changed inside a moved block regain vivid emphasis. */
  [data-solus-moved],
  [data-solus-moved] * {
    color: var(--solus-text-tertiary) !important;
    background-color: transparent !important;
  }
  [data-solus-move-edit] {
    color: var(--solus-text-primary) !important;
    border-radius: 2px;
  }
  [data-solus-move-edit='old'] {
    background-color: var(--solus-diff-removed-emphasis-vivid) !important;
  }
  [data-solus-move-edit='new'] {
    background-color: var(--solus-diff-added-emphasis-vivid) !important;
  }
  /* Ensure annotations land in the correct grid column in split+wrap mode.
     Without these, auto-placement can put additions-side annotations in cols 1-2. */
  [data-diff-type='split'][data-overflow='wrap'] [data-deletions] > [data-gutter-buffer='annotation'] {
    grid-column: 1;
  }
  [data-diff-type='split'][data-overflow='wrap'] [data-deletions] > [data-line-annotation] {
    grid-column: 2;
  }
  [data-diff-type='split'][data-overflow='wrap'] [data-additions] > [data-gutter-buffer='annotation'] {
    grid-column: 3;
  }
  [data-diff-type='split'][data-overflow='wrap'] [data-additions] > [data-line-annotation] {
    grid-column: 4;
  }
  /* A compact pane: scale the file-header chrome down a notch so it stays
     proportional. Keyed on the pane, not the window — a diff opened as a
     companion is narrow on any display, and used to draw the roomy header in a
     380px column. The height here is mirrored by DiffStream's
     \`diffHeaderHeight\`, which reads the same pane width through
     \`isCompactPane\`; keep the two in sync (DIFF_HEADER_HEIGHT_COMPACT). */
  @container pane (max-width: 48rem) {
    [data-diffs-header='default'] {
      min-height: 36px;
      height: 36px;
      padding-inline: 11px;
      font-size: 0.75rem;
    }
    [data-diffs-header='default'] [data-metadata] {
      font-size: 0.75rem;
    }
  }
  /* A stacked pane: tightest tier so the filename + stats still fit. Height
     mirrors DIFF_HEADER_HEIGHT_PHONE in DiffStream, via \`isStackedPane\`. Must
     follow the compact block so it wins by source order. */
  @container pane (max-width: 30rem) {
    [data-diffs-header='default'] {
      min-height: 32px;
      height: 32px;
      padding-inline: 10px;
      font-size: 0.75rem;
    }
    [data-diffs-header='default'] [data-metadata] {
      font-size: 0.75rem;
    }
  }
`

export const DIFF_CARD_CSS = `
  :host {
    background-color: var(--solus-diff-surface) !important;
    --diffs-bg-separator-override: transparent;
  }
  [data-separator] {
    background-color: transparent !important;
    box-shadow:
      inset 0 1px 0 0 var(--hairline),
      inset 0 -1px 0 0 var(--hairline);
  }
  [data-separator][data-separator-first] {
    box-shadow: inset 0 -1px 0 0 var(--hairline);
  }
  [data-separator][data-separator-last] {
    box-shadow: inset 0 1px 0 0 var(--hairline);
  }
`

export const DIFF_FIND_HIGHLIGHT_CSS = `
  ::highlight(solus-diff-find) {
    background-color: var(--solus-diff-find-bg);
    color: var(--solus-diff-find-text);
  }
  ::highlight(solus-diff-find-active) {
    background-color: var(--solus-diff-find-active-bg);
    color: var(--solus-diff-find-active-text);
  }
`
