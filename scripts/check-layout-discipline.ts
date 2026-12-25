
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { z } from 'zod'

const COMPONENTS_ROOT = 'packages/workspace-ui/src/components'

const VIEWPORT_ANCHORED = [
  'command-palette/',
  'comments/CommentLayer.svelte',
  'input/UnifiedAutocompleteMenu.svelte',
  'layout/ActionOrb.css',
  'layout/ActionOrb.svelte',
  'ui/Dropdown.svelte',
  'ui/dropdown-menu/',
  'ui/tooltip/',
  'ui/toast/',
  'popoverLayer.svelte.ts',
  'portal.ts',
  'document-shell/lib/selection-bubble.ts',
  'ui/modal-resize/',
]

type Rule = 'spill' | 'viewport-unit' | 'window-read' | 'card-percent-width'

type Failure = {
  path: string
  line: number
  rule: Rule
  detail: string
}

const ESCAPES_PANE_TREE = /use:portal[={]|getPopoverLayer|\.showModal\(|position:\s*fixed|(?<![\w-])fixed(?![\w-])\s+inset-0/u

function isViewportAnchored(path: string, source: string): boolean {
  return VIEWPORT_ANCHORED.some((entry) => path.includes(entry)) || ESCAPES_PANE_TREE.test(source)
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(svelte|css|ts)$/u.test(entry.name) && !entry.name.endsWith('.test.ts')) out.push(full)
  }
  return out
}

function withoutComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/[^\n]*/gu, (match, lead: string | undefined) => {
    const body = match.slice(lead?.length ?? 0)
    return (lead ?? '') + body.replace(/[^\n]/gu, ' ')
  })
}

function lineOf(source: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++
  return line
}






type Tag = {
  name: string
  attributes: string
  start: number
  closing: boolean
  selfClosing: boolean
}

function scanTags(source: string): Tag[] {
  const tags: Tag[] = []
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '<') continue
    const nameMatch = /^<(\/?)([a-zA-Z][\w.:-]*)/u.exec(source.slice(i, i + 64))
    if (!nameMatch) continue

    let cursor = i + nameMatch[0].length
    let quote = ''
    let braces = 0
    for (; cursor < source.length; cursor++) {
      const char = source[cursor]
      if (quote) {
        if (char === quote) quote = ''
        continue
      }
      if (char === '"' || char === "'" || char === '`') { quote = char; continue }
      if (char === '{') { braces++; continue }
      if (char === '}') { braces--; continue }
      if (char === '>' && braces === 0) break
    }
    if (cursor >= source.length) break

    const attributes = source.slice(i + nameMatch[0].length, cursor)
    tags.push({
      name: nameMatch[2],
      attributes,
      start: i,
      closing: nameMatch[1] === '/',
      selfClosing: attributes.trimEnd().endsWith('/'),
    })
    i = cursor
  }
  return tags
}

function hasClass(text: string, name: string): boolean {
  return new RegExp(String.raw`(?<![\w-])${name}(?![\w.-])`, 'u').test(text)
}

const RIGID = /(?<![\w-])(?:flex-)?shrink-0(?![\w.-])/u

export function findSpills(source: string, path: string): Failure[] {
  const failures: Failure[] = []
  const tags = scanTags(source)

  for (let index = 0; index < tags.length; index++) {
    const tag = tags[index]
    if (tag.closing || tag.selfClosing) continue
    if (tag.name !== 'button' && tag.name !== 'a') continue
    if (!hasClass(tag.attributes, 'min-w-0')) continue
    if (hasClass(tag.attributes, 'overflow-hidden') || hasClass(tag.attributes, 'overflow-clip')) continue

    let depth = 1
    let rigidChildren = 0
    for (let inner = index + 1; inner < tags.length && depth > 0; inner++) {
      const child = tags[inner]
      if (child.name === tag.name) depth += child.closing ? -1 : (child.selfClosing ? 0 : 1)
      if (depth === 0) break
      if (!child.closing && RIGID.test(child.attributes)) rigidChildren++
    }
    if (rigidChildren === 0) continue

    failures.push({
      path,
      line: lineOf(source, tag.start),
      rule: 'spill',
      detail: `<${tag.name}> has min-w-0, no overflow clip, and ${rigidChildren} rigid ${rigidChildren === 1 ? 'child' : 'children'}`,
    })
  }
  return failures
}



function isViewportCap(source: string, index: number): boolean {
  let depth = 0
  for (let i = index; i >= 0; i--) {
    const char = source[i]
    if (char === ')') depth++
    else if (char === '(') {
      if (depth > 0) { depth--; continue }
      const name = /([a-zA-Z-]+)$/u.exec(source.slice(Math.max(0, i - 16), i))
      if (name && (name[1] === 'min' || name[1] === 'max')) return true
    } else if (char === '\n' && depth === 0) return false
  }
  return false
}

function findViewportUnits(source: string, path: string): Failure[] {
  if (isViewportAnchored(path, source)) return []
  const failures: Failure[] = []
  const pattern = /(?<![\w.-])(\d+(?:\.\d+)?)(vw|dvw|svw|lvw|vi)(?![\w-])/gu
  for (const match of source.matchAll(pattern)) {
    if (isViewportCap(source, match.index)) continue
    failures.push({
      path,
      line: lineOf(source, match.index),
      rule: 'viewport-unit',
      detail: `${match[1]}${match[2]} measures the OS window, not the container`,
    })
  }
  return failures
}






const PERCENT_WIDTH_CLASS = /(?<![\w:-])w-\[\d+(?:\.\d+)?%\]/u

export function findCardPercentWidths(source: string, path: string): Failure[] {
  if (!path.endsWith('.svelte')) return []
  return scanTags(source)
    .filter((tag) => !tag.closing && hasClass(tag.attributes, 'mx-auto') && PERCENT_WIDTH_CLASS.test(tag.attributes))
    .map((tag): Failure => ({
      path,
      line: lineOf(source, tag.start),
      rule: 'card-percent-width',
      detail: 'a centred percentage width breaks the column edge; transcript cards are full column width',
    }))
}



const WINDOW_READS = [
  /(?<![\w.])window\.innerWidth(?![\w])/gu,
  /(?<![\w])isMobileViewport(?![\w])/gu,
  /(?<![\w])isCompactViewport(?![\w])/gu,
  /(?<![\w])workAreaWidth(?![\w])/gu,
]

function findWindowReads(source: string, path: string): Failure[] {
  if (isViewportAnchored(path, source)) return []
  const failures: Failure[] = []
  for (const pattern of WINDOW_READS) {
    for (const match of source.matchAll(pattern)) {
      failures.push({
        path,
        line: lineOf(source, match.index),
        rule: 'window-read',
        detail: `${match[0]} measures the OS window, not the container`,
      })
    }
  }
  return failures
}








const BASELINE_PATH = 'scripts/layout-discipline-baseline.json'

const baselineSchema = z.record(z.string(), z.number())
type Baseline = z.infer<typeof baselineSchema>

function keyOf(failure: Failure): string {
  return `${failure.rule} ${failure.path}`
}

export function collect(root: string, files = walk(join(root, COMPONENTS_ROOT))): Failure[] {
  const failures: Failure[] = []
  for (const file of files) {
    const path = relative(root, file).split(sep).join('/')
    const source = readFileSync(file, 'utf8')
    if (file.endsWith('.svelte')) failures.push(...findSpills(source, path))
    const code = withoutComments(source)
    failures.push(
      ...findViewportUnits(code, path),
      ...findWindowReads(code, path),
      ...findCardPercentWidths(code, path),
    )
  }
  return failures.sort((a, b) =>
    a.rule.localeCompare(b.rule) || a.path.localeCompare(b.path) || a.line - b.line)
}

export function readBaseline(root: string): Baseline {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))
    return baselineSchema.parse(parsed)
  } catch {
    return {}
  }
}

export function countByKey(failures: Failure[]) {
  const counts: Baseline = {}
  for (const failure of failures) counts[keyOf(failure)] = (counts[keyOf(failure)] ?? 0) + 1
  return counts
}

export function regressions(counts: Baseline, baseline: Baseline): string[] {
  const keys = new Set([...Object.keys(counts), ...Object.keys(baseline)])
  return [...keys].filter((key) => (counts[key] ?? 0) !== (baseline[key] ?? 0)).sort()
}

if (import.meta.main) {
  const root = process.cwd()
  const files = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
  if (files.length && process.argv.includes('--update')) throw new Error('Baseline updates require the full component tree.')
  const failures = collect(root, files.length ? files : undefined)
  const counts = countByKey(failures)

  if (process.argv.includes('--update')) {
    writeFileSync(join(root, BASELINE_PATH), `${JSON.stringify(counts, null, 2)}\n`)
    console.log(`layout discipline: baseline written, ${failures.length} known failures`)
    process.exit(0)
  }

  if (process.argv.includes('--list')) {
    let previousRule: Rule | null = null
    for (const failure of failures) {
      if (failure.rule !== previousRule) {
        console.log(`\n${failure.rule}`)
        previousRule = failure.rule
      }
      console.log(`  ${failure.path}:${failure.line} — ${failure.detail}`)
    }
    console.log(`\n${failures.length} failures.`)
    process.exit(0)
  }

  const baseline = readBaseline(root)
  const selected = new Set(files)
  const changed = regressions(counts, baseline).filter((key) => !files.length || selected.has(key.slice(key.indexOf(' ') + 1)))
  if (changed.length === 0) {
    console.log(`layout discipline: clean (${failures.length} known failures at baseline)`)
    process.exit(0)
  }

  for (const key of changed) {
    const rule = key.slice(0, key.indexOf(' '))
    const path = key.slice(key.indexOf(' ') + 1)
    const now = counts[key] ?? 0
    const was = baseline[key] ?? 0
    console.log(now > was
      ? `${path}: ${now - was} new ${rule} failure(s)`
      : `${path}: ${was - now} ${rule} failure(s) fixed — run \`bun scripts/check-layout-discipline.ts --update\``)
    for (const failure of failures.filter((f) => keyOf(f) === key)) {
      console.log(`  ${failure.path}:${failure.line} — ${failure.detail}`)
    }
  }
  console.log('\nWidth is declared by containers: packages/workspace-ui/CLAUDE.md')
  process.exit(1)
}
