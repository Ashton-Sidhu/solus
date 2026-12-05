import { z } from 'zod'
import { appConfigValueProblem, type AppConfigField, type AppConfigState, type AppConfigValue } from '@solus/contracts/apps'
import type { CodeLineMark, CodeProblem } from '../../../code-editor/lib/code-marks'


export function configDocumentText(fields: readonly AppConfigState[], pick: 'value' | 'default' = 'value'): string {
  if (fields.length === 0) return '{}'
  const lines = fields.map((field, index) => `  ${JSON.stringify(field.name)}: ${JSON.stringify(pick === 'value' ? field.value : field.default)}${index < fields.length - 1 ? ',' : ''}`)
  return `{\n${lines.join('\n')}\n}`
}

export interface ConfigFix {
  label: string
  text: string
}

export interface ConfigProblem {
  title: string
  message: string
  line: number
  from: number
  to: number
  fix: ConfigFix | null
}

export type ConfigEntryState = 'changed' | 'default' | 'saved'

export interface ConfigEntry {
  name: string
  field: AppConfigState | null
  line: number
  valueFrom: number
  valueTo: number
  value: AppConfigValue | null
  state: ConfigEntryState
}

export interface ConfigChange {
  field: AppConfigState
  value: AppConfigValue | null
}

export interface ConfigAnalysis {
  entries: ConfigEntry[]
  problems: ConfigProblem[]
  changes: ConfigChange[]
}

export function configEditSummary(analysis: Pick<ConfigAnalysis, 'changes' | 'problems'>): string {
  const changes = analysis.changes.length
  const problems = analysis.problems.length
  const parts = [changes === 1 ? '1 change' : `${changes} changes`]
  if (problems > 0) parts.push(problems === 1 ? '1 problem' : `${problems} problems`)
  return parts.join(' · ')
}

export function configEntryAtLine(analysis: ConfigAnalysis, line: number): ConfigEntry | null {
  return analysis.entries.find((entry) => entry.line === line) ?? null
}

export interface ConfigCodeMarks {
  problems: CodeProblem[]
  lines: CodeLineMark[]
}

export function configCodeMarks(analysis: ConfigAnalysis): ConfigCodeMarks {
  const problems = analysis.problems.map((problem): CodeProblem => ({ ...problem, fix: problem.fix ? { label: problem.fix.label, insert: problem.fix.text } : null }))
  const lines = analysis.entries.flatMap((entry): CodeLineMark[] => {
    const field = entry.field
    if (entry.state === 'changed') {
      const isText = field?.type === 'text' || field?.type === 'choice' || field?.type === 'model'
      return [{ line: entry.line, isChanged: true, hint: field ? `was ${isText ? JSON.stringify(field.value) : String(field.value)}` : null, isQuietHint: false }]
    }
    if (entry.state === 'default' && field) return [{ line: entry.line, isChanged: false, hint: 'default', isQuietHint: true }]
    return []
  })
  return { problems, lines }
}

export function analyzeConfigDocument(text: string, fields: readonly AppConfigState[]): ConfigAnalysis {
  const lineOf = lineFinder(text)
  const scan = scanFlatObject(text)
  const problems: ConfigProblem[] = []
  if ('error' in scan) {
    problems.push({ title: 'Not valid JSON.', message: scan.error.message, line: lineOf(scan.error.at), from: scan.error.at, to: Math.min(text.length, scan.error.at + 1), fix: null })
    return { entries: [], problems, changes: [] }
  }

  const byName = new Map(fields.map((field) => [field.name, field]))
  const seen = new Set<string>()
  const entries: ConfigEntry[] = []
  const given = new Map<string, AppConfigValue>()
  for (const pair of scan.pairs) {
    const field = byName.get(pair.key) ?? null
    const line = lineOf(pair.keyFrom)
    const span = { line, from: pair.valueFrom, to: pair.valueTo }
    if (seen.has(pair.key)) {
      problems.push({ title: 'Set twice.', message: `${pair.key} is set more than once. Keep one.`, line, from: pair.keyFrom, to: pair.keyTo, fix: null })
      continue
    }
    seen.add(pair.key)
    if (!field) {
      problems.push({ title: 'Unknown setting.', message: `The app declares no setting named ${pair.key}.`, line, from: pair.keyFrom, to: pair.keyTo, fix: null })
      entries.push({ name: pair.key, field: null, line, valueFrom: pair.valueFrom, valueTo: pair.valueTo, value: null, state: 'changed' })
      continue
    }
    const checked = checkValue(field, pair.value)
    if ('problem' in checked) problems.push({ ...checked.problem, ...span })
    const value = 'value' in checked ? checked.value : null
    if (value !== null) given.set(field.name, value)
    const state: ConfigEntryState = value === null || value !== field.value ? 'changed' : field.isDefault ? 'default' : 'saved'
    entries.push({ name: field.name, field, line, valueFrom: pair.valueFrom, valueTo: pair.valueTo, value, state })
  }

  const changes: ConfigChange[] = []
  for (const field of fields) {
    if (!seen.has(field.name)) {
      if (!field.isDefault) changes.push({ field, value: null })
      continue
    }
    const value = given.get(field.name)
    if (value === undefined || value === field.value) continue
    changes.push({ field, value: value === field.default ? null : value })
  }
  return { entries, problems, changes }
}

export function configTypeText(field: AppConfigField): string {
  switch (field.type) {
    case 'text':
      return field.multiline ? 'Text, several lines' : 'Text'
    case 'number':
      return field.integer ? 'Whole number' : 'Number'
    case 'boolean':
      return 'On or off'
    case 'choice':
      return 'Choice'
    case 'model':
      return 'Model id'
  }
}

export function configRangeText(field: AppConfigField): string | null {
  if (field.type !== 'number') return null
  if (field.min !== undefined && field.max !== undefined) return `${field.min} to ${field.max}`
  if (field.min !== undefined) return `At least ${field.min}`
  if (field.max !== undefined) return `At most ${field.max}`
  return null
}

export function replaceConfigValue(text: string, analysis: ConfigAnalysis, name: string, valueText: string): { from: number; to: number; insert: string } | null {
  const entry = analysis.entries.find((candidate) => candidate.name === name)
  if (entry) return { from: entry.valueFrom, to: entry.valueTo, insert: valueText }
  const close = text.lastIndexOf('}')
  if (close === -1 || analysis.problems.some((problem) => problem.title === 'Not valid JSON.')) return null
  const before = text.slice(0, close).trimEnd()
  const needsComma = !before.endsWith('{')
  const from = before.length
  return { from, to: close, insert: `${needsComma ? ',' : ''}\n  ${JSON.stringify(name)}: ${valueText}\n` }
}


function describeTakes(field: AppConfigField): string {
  switch (field.type) {
    case 'text':
      return 'text in quotes'
    case 'number': {
      const kind = field.integer ? 'a whole number' : 'a number'
      const range = configRangeText(field)
      return range ? `${kind} ${field.min !== undefined && field.max !== undefined ? `from ${field.min} to ${field.max}` : range.toLowerCase()}` : kind
    }
    case 'boolean':
      return 'true or false'
    case 'choice':
      return `one of ${field.options.map((option) => JSON.stringify(option.value)).join(', ')}`
    case 'model':
      return 'a model id in quotes, or "" for the Solus default'
  }
}

type ProblemWords = Omit<ConfigProblem, 'line' | 'from' | 'to'>
type CheckedValue = { value: AppConfigValue } | { problem: ProblemWords }

const wrongType = (field: AppConfigField, fix: ConfigFix | null = null): CheckedValue => ({ problem: { title: 'Wrong type.', message: takesText(field), fix } })
const useFix = (value: AppConfigValue): ConfigFix => ({ label: `Use ${JSON.stringify(value)}`, text: JSON.stringify(value) })

function takesText(field: AppConfigField): string {
  return `${field.name} takes ${describeTakes(field)}.`
}

function checkValue(field: AppConfigField, scanned: ScannedValue): CheckedValue {
  switch (field.type) {
    case 'number':
      return checkNumber(field, scanned)
    case 'boolean':
      if (scanned.kind === 'boolean') return { value: scanned.value }
      return wrongType(field, scanned.kind === 'text' && (scanned.text === 'true' || scanned.text === 'false') ? useFix(scanned.text === 'true') : null)
    case 'choice':
      return checkChoice(field, scanned)
    case 'text':
    case 'model':
      if (scanned.kind !== 'text') return wrongType(field, scanned.kind === 'number' ? useFix(String(scanned.number)) : scanned.kind === 'boolean' ? useFix(String(scanned.value)) : null)
      return checkedByContract(field, scanned.text)
  }
}

function checkNumber(field: Extract<AppConfigField, { type: 'number' }>, scanned: ScannedValue): CheckedValue {
  const given = scanned.kind === 'number' ? scanned.number : scanned.kind === 'text' && scanned.text.trim() !== '' && Number.isFinite(Number(scanned.text)) ? Number(scanned.text) : null
  if (given === null) return wrongType(field)
  const whole = field.integer ? Math.round(given) : given
  const nearest = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, whole))
  const fix = { label: `Use ${nearest}`, text: JSON.stringify(nearest) }
  if (scanned.kind !== 'number') return wrongType(field, fix)
  if (nearest !== whole) return { problem: { title: 'Out of range.', message: takesText(field), fix } }
  if (whole !== given) return { problem: { title: 'Not a whole number.', message: takesText(field), fix } }
  return checkedByContract(field, given)
}

function checkChoice(field: Extract<AppConfigField, { type: 'choice' }>, scanned: ScannedValue): CheckedValue {
  if (scanned.kind !== 'text') return wrongType(field)
  if (field.options.some((option) => option.value === scanned.text)) return checkedByContract(field, scanned.text)
  const typed = scanned.text.toLowerCase()
  const match = field.options.find((option) => option.value.toLowerCase() === typed || option.label.toLowerCase() === typed)
  return { problem: { title: 'Not an option.', message: takesText(field), fix: match ? useFix(match.value) : null } }
}

function checkedByContract(field: AppConfigField, value: AppConfigValue): CheckedValue {
  const problem = appConfigValueProblem(field, value)
  return problem ? { problem: { title: 'Not a value of this setting.', message: problem, fix: null } } : { value }
}


type ScannedValue =
  | { kind: 'text'; text: string }
  | { kind: 'number'; number: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'nested' }

interface ScannedPair {
  key: string
  keyFrom: number
  keyTo: number
  value: ScannedValue
  valueFrom: number
  valueTo: number
}

type Scan = { pairs: ScannedPair[] } | { error: { message: string; at: number } }

function scanFlatObject(text: string): Scan {
  let at = 0
  const fail = (message: string, where = at): Scan => ({ error: { message, at: Math.min(where, Math.max(0, text.length - 1)) } })
  const skipSpace = () => {
    while (at < text.length && /\s/.test(text[at]!)) at++
  }
  const readString = (): { value: string; to: number } | null => {
    const from = at
    if (text[at] !== '"') return null
    at++
    while (at < text.length && text[at] !== '"') {
      if (text[at] === '\n') return null
      at += text[at] === '\\' ? 2 : 1
    }
    if (at >= text.length) return null
    at++
    const decoded = jsonString(text.slice(from, at))
    return decoded === null ? null : { value: decoded, to: at }
  }
  const readValue = (): { value: ScannedValue; from: number; to: number } | null => {
    const from = at
    const char = text[at]
    if (char === '"') {
      const read = readString()
      return read ? { value: { kind: 'text', text: read.value }, from, to: read.to } : null
    }
    if (char === '{' || char === '[') {
      let depth = 0
      while (at < text.length) {
        const current = text[at]!
        if (current === '"') {
          if (!readString()) return null
          continue
        }
        if (current === '{' || current === '[') depth++
        if (current === '}' || current === ']') depth--
        at++
        if (depth === 0) break
      }
      if (depth !== 0 || !isJson(text.slice(from, at))) return null
      return { value: { kind: 'nested' }, from, to: at }
    }
    const match = /^(?:(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false)|null)/.exec(text.slice(at))
    if (!match) return null
    at += match[0].length
    const value: ScannedValue = match[1] ? { kind: 'number', number: Number(match[1]) } : match[2] ? { kind: 'boolean', value: match[2] === 'true' } : { kind: 'null' }
    return { value, from, to: at }
  }

  skipSpace()
  if (text[at] !== '{') return fail('The config is one object: it starts with {.')
  at++
  const pairs: ScannedPair[] = []
  skipSpace()
  if (text[at] === '}') at++
  else {
    for (;;) {
      skipSpace()
      const keyFrom = at
      const key = readString()
      if (!key) return fail('A setting starts with its name in double quotes.', keyFrom)
      skipSpace()
      if (text[at] !== ':') return fail(`Put a colon after "${key.value}".`)
      at++
      skipSpace()
      const value = readValue()
      if (!value) return fail(`The value of "${key.value}" is not a JSON value.`)
      pairs.push({ key: key.value, keyFrom, keyTo: key.to, value: value.value, valueFrom: value.from, valueTo: value.to })
      skipSpace()
      if (text[at] === ',') {
        at++
        continue
      }
      if (text[at] === '}') {
        at++
        break
      }
      return fail('Put a comma between two settings, or } at the end.')
    }
  }
  skipSpace()
  if (at < text.length) return fail('Nothing comes after the closing }.')
  return { pairs }
}

const jsonStringSchema = z.string()

function isJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function jsonString(text: string): string | null {
  if (!isJson(text)) return null
  const decoded = jsonStringSchema.safeParse(JSON.parse(text))
  return decoded.success ? decoded.data : null
}

function lineFinder(text: string): (offset: number) => number {
  const starts = [0]
  for (let index = 0; index < text.length; index++) if (text[index] === '\n') starts.push(index + 1)
  return (offset) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }
}
