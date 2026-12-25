/**
 * Paints the person's theme CSS (docs/internals/10_workspace-ui.md#theme-css-is-a-public-contract) into one adopted
 * stylesheet. Adopted sheets order after the document's own, and they cannot
 * hold @import.
 *
 * Theme CSS comes from agents and from pastes, so it must not load a file: a
 * url() on an attribute selector can send what is on screen to another host.
 * The browser parses the text first, so each check sees a normalized value, and
 * a CSS escape in a function name cannot get past it.
 */

import { themeCssValueLoadsFile } from '@solus/contracts/theme-css'

interface ThemeDeclarations {
  readonly length: number
  item(index: number): string
  getPropertyValue(property: string): string
  removeProperty(property: string): string
}

interface ThemeRule {
  readonly cssText: string
  readonly style?: ThemeDeclarations
  readonly cssRules?: ArrayLike<ThemeRule>
  deleteRule?(index: number): void
  readonly appendRule?: unknown
  readonly initialValue?: string | null
  readonly nameList?: unknown
  readonly namespaceURI?: string
}

export interface ThemeRuleParent {
  readonly cssRules: ArrayLike<ThemeRule>
  deleteRule(index: number): void
}

function stripDeclarations(style: ThemeDeclarations): void {
  for (let index = style.length - 1; index >= 0; index--) {
    const property = style.item(index)
    if (themeCssValueLoadsFile(style.getPropertyValue(property))) style.removeProperty(property)
  }
}

function isRuleParent(rule: ThemeRule): rule is ThemeRule & ThemeRuleParent {
  return rule.cssRules !== undefined && rule.deleteRule !== undefined
}

export function stripFileLoads(parent: ThemeRuleParent): void {
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules[index]
    if (!rule) continue
    if (rule.style) stripDeclarations(rule.style)
    if (rule.appendRule !== undefined) {
      for (const frame of Array.from(rule.cssRules ?? [])) if (frame.style) stripDeclarations(frame.style)
    } else if (isRuleParent(rule)) {
      stripFileLoads(rule)
    } else if (rule.initialValue !== undefined) {
      if (themeCssValueLoadsFile(rule.initialValue ?? '')) parent.deleteRule(index)
    } else if (!rule.style && rule.nameList === undefined && rule.namespaceURI === undefined) {
      parent.deleteRule(index)
    }
  }
}

let themeSheet: CSSStyleSheet | null = null
let appliedCss = ''
const followers = new Set<(css: string) => void>()

function safeThemeCss(): string {
  return Array.from(themeSheet?.cssRules ?? [], (rule) => rule.cssText).join('\n')
}

export function followThemeCss(onCss: (css: string) => void): () => void {
  followers.add(onCss)
  onCss(safeThemeCss())
  return () => followers.delete(onCss)
}

export function applyThemeCss(css: string): void {
  if (css === appliedCss) return
  appliedCss = css
  if (!themeSheet) {
    themeSheet = new CSSStyleSheet()
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, themeSheet]
  }
  themeSheet.replaceSync(css)
  stripFileLoads(themeSheet)
  for (const follower of followers) follower(safeThemeCss())
}
