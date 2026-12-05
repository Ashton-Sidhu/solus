import type { Completion } from '@codemirror/autocomplete'

export interface SwatchCompletion extends Completion {
  swatch?: string
}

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
