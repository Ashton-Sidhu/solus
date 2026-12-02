import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { THEME_COLOR_TOKENS, THEME_CSS_HOOKS } from '@solus/contracts/theme-css'
import type { SwatchCompletion } from '../../code-editor/lib/completion-swatch'

/**
 * Completion for Custom CSS: the color tokens and the `data-slot` selectors
 * that theme CSS may rely on (`@solus/contracts/theme-css`). Only those: other
 * custom properties and class names change between releases, so offering them
 * would teach a theme that breaks. Each row says what the token colors or the
 * slot styles, and a token shows its color as the page paints it now.
 */

const TOKENS: SwatchCompletion[] = THEME_COLOR_TOKENS.map((entry) => ({
  label: entry.token,
  detail: entry.colors,
  type: 'variable',
  swatch: `var(${entry.token})`,
}))

const SLOT_NAMES: Completion[] = THEME_CSS_HOOKS.map((hook) => ({ label: hook.slot, detail: hook.styles, type: 'class' }))

/** After `[data-slot=` with no quote, the name comes with its quotes. */
const QUOTED_SLOT_NAMES: Completion[] = THEME_CSS_HOOKS.map((hook) => ({
  label: hook.slot,
  apply: `"${hook.slot}"`,
  detail: hook.styles,
  type: 'class',
}))

/** At `[`, the whole selector. */
const SLOT_SELECTORS: Completion[] = THEME_CSS_HOOKS.map((hook) => ({
  label: `[data-slot="${hook.slot}"]`,
  detail: hook.styles,
  type: 'class',
}))

export function themeCssCompletion(context: CompletionContext): CompletionResult | null {
  // A slot name inside its selector: `[data-slot="us`.
  const slotValue = context.matchBefore(/\[data-slot=["']?[\w-]*/)
  if (slotValue) {
    const opening = /^\[data-slot=(["']?)/.exec(slotValue.text)!
    return {
      from: slotValue.from + opening[0].length,
      options: opening[1] ? SLOT_NAMES : QUOTED_SLOT_NAMES,
      validFor: /^[\w-]*$/,
    }
  }
  // A selector that has only begun: `[` or `[da`.
  const selector = context.matchBefore(/\[[\w-]*/)
  if (selector) return { from: selector.from, options: SLOT_SELECTORS, validFor: /^\[[\w-]*$/ }
  // A token, where it is set or where `var()` reads it.
  const token = context.matchBefore(/--[\w-]*/)
  if (token) return { from: token.from, options: TOKENS, validFor: /^--[\w-]*$/ }
  return null
}
