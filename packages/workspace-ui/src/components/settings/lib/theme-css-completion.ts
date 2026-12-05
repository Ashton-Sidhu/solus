import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { THEME_COLOR_TOKENS, THEME_CSS_HOOKS } from '@solus/contracts/theme-css'
import type { SwatchCompletion } from '../../code-editor/lib/completion-swatch'


const TOKENS: SwatchCompletion[] = THEME_COLOR_TOKENS.map((entry) => ({
  label: entry.token,
  detail: entry.colors,
  type: 'variable',
  swatch: `var(${entry.token})`,
}))

const SLOT_NAMES: Completion[] = THEME_CSS_HOOKS.map((hook) => ({ label: hook.slot, detail: hook.styles, type: 'class' }))

const QUOTED_SLOT_NAMES: Completion[] = THEME_CSS_HOOKS.map((hook) => ({
  label: hook.slot,
  apply: `"${hook.slot}"`,
  detail: hook.styles,
  type: 'class',
}))

const SLOT_SELECTORS: Completion[] = THEME_CSS_HOOKS.map((hook) => ({
  label: `[data-slot="${hook.slot}"]`,
  detail: hook.styles,
  type: 'class',
}))

export function themeCssCompletion(context: CompletionContext): CompletionResult | null {
  const slotValue = context.matchBefore(/\[data-slot=["']?[\w-]*/)
  if (slotValue) {
    const opening = /^\[data-slot=(["']?)/.exec(slotValue.text)!
    return {
      from: slotValue.from + opening[0].length,
      options: opening[1] ? SLOT_NAMES : QUOTED_SLOT_NAMES,
      validFor: /^[\w-]*$/,
    }
  }
  const selector = context.matchBefore(/\[[\w-]*/)
  if (selector) return { from: selector.from, options: SLOT_SELECTORS, validFor: /^\[[\w-]*$/ }
  const token = context.matchBefore(/--[\w-]*/)
  if (token) return { from: token.from, options: TOKENS, validFor: /^--[\w-]*$/ }
  return null
}
