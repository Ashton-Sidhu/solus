import type { Case } from './cases'

export function extract(answer: string) {
  const match = answer.match(/^\s*```html[^\n]*\n([\s\S]*?)^\s*```\s*$/im)
  return match?.[1]?.trim() ?? (/^(?:<!doctype html|<html\b)/i.test(answer.trim()) ? answer.trim() : '')
}

export interface View {
  name: string
  overflow: number
  empty: boolean
  errors: string[]
}

export function grade(entry: Case, answer: string, views: View[]): string[] {
  if (entry.expected.render === false) {
    if (/```|<(?:html|svg|canvas|style|script|div)\b|!\[.*\]\(/i.test(answer)) return ['Expected plain text']
    if (!answer.trim() || /[.?!]\s+\S/.test(answer.trim())) return ['Expected one sentence']
    return []
  }
  if (!extract(answer)) return ['Missing HTML']
  if (!views.length) throw new Error('No preview measurements')
  const problems: string[] = []
  for (const view of views) {
    if (view.empty) problems.push(`${view.name} is empty`)
    if (view.overflow > 1) problems.push(`${view.name} overflows by ${view.overflow}px`)
    for (const message of view.errors) problems.push(`${view.name} — ${message}`)
  }
  return problems
}

export function verdict(samples: { problems: string[] }[]) {
  if (!samples.length) throw new Error('No samples')
  const failed = samples.filter((row) => row.problems.length > 0).length
  return failed * 2 >= samples.length ? 'fail' : 'pass'
}
