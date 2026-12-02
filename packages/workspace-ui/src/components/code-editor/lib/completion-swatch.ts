import type { Completion } from '@codemirror/autocomplete'

/** A completion that names a color: `swatch` is a CSS color, such as `var(--solus-accent)`. */
export interface SwatchCompletion extends Completion {
  swatch?: string
}

/**
 * Draws the color before the name, at the place of CodeMirror's icon. A
 * `var()` swatch reads the live page, so it shows the color as it is now,
 * with any theme CSS that paints while it is typed.
 */
export const completionSwatch = {
  position: 20,
  render(completion: SwatchCompletion): HTMLElement | null {
    if (!completion.swatch) return null
    const swatch = document.createElement('span')
    swatch.className = 'cm-completionSwatch'
    swatch.style.backgroundColor = completion.swatch
    return swatch
  },
}
