import type {
  CodeIntelExternalDocumentation,
  CodeIntelFreshness,
  CodeIntelLanguageStatus,
  CodeIntelLocation,
  CodeIntelReference,
  CodeIntelReferencePreview,
  CodeIntelSymbol,
  CodeIntelSymbolResult,
} from '@solus/contracts/code-intel'
import type { HostApi } from '@solus/client-core/host-api'
import type { IpcContext } from '@solus/contracts/types'

export interface CodeSymbolLookup {
  serverId: string
  api: HostApi
  ctx: IpcContext
  root: string
  path: string
  line: number
  character: number
  token: string
  anchor: DOMRect
}

const FENCE = /^```[^\n]*\n([\s\S]*?)\n?```$/

export interface DocumentationParts {
  signature: string | null
  description: string[]
}

export function splitDocumentation(documentation: string[]): DocumentationParts {
  const [first, ...rest] = documentation
  const fenced = first ? FENCE.exec(first.trim()) : null
  if (fenced) return { signature: fenced[1]!.trim(), description: rest }
  return { signature: null, description: documentation }
}

export function mdnReferenceFor(symbol: CodeIntelSymbol | null): CodeIntelExternalDocumentation | null {
  if (!symbol?.externalDocumentation) return null
  if (splitDocumentation(symbol.documentation).description.length > 0) return null
  return symbol.externalDocumentation
}

export interface SignatureParts {
  keyword: string
  name: string
  rest: string
}

export function signatureParts(signature: string | null, name: string, kind: string): SignatureParts {
  const oneLine = signature?.replace(/\s+/g, ' ').trim() ?? ''
  if (!oneLine) return { keyword: kind, name, rest: '' }
  const at = oneLine.search(new RegExp(`(?<![\\w$])${escapeForRegExp(name)}(?![\\w$])`))
  if (at === -1) return { keyword: '', name: oneLine, rest: '' }
  return {
    keyword: oneLine.slice(0, at).trim(),
    name,
    rest: oneLine.slice(at + name.length),
  }
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export interface LocationParts {
  dir: string
  name: string
  line: number
}

export function locationLabel(location: CodeIntelLocation): LocationParts {
  const slash = location.path.lastIndexOf('/')
  return {
    dir: slash === -1 ? '' : location.path.slice(0, slash + 1),
    name: slash === -1 ? location.path : location.path.slice(slash + 1),
    line: location.range.startLine + 1,
  }
}

export function hasUsefulSymbolAnswer(result: CodeIntelSymbolResult): boolean {
  if (!result.ok || !result.symbol) return false
  const symbol = result.symbol
  return Boolean(
    symbol.definition ||
      symbol.externalDocumentation ||
      symbol.documentation.length > 0 ||
      symbol.references.length > 0,
  )
}

export type CodeSymbolAvailability = 'symbol' | 'status' | 'none'

export function symbolAvailability(result: CodeIntelSymbolResult): CodeSymbolAvailability {
  if (hasUsefulSymbolAnswer(result)) return 'symbol'
  return cardNotice(result, null) ? 'status' : 'none'
}

export function sameFile(a: string, b: string): boolean {
  if (a === b) return true
  return a.endsWith(`/${b}`) || b.endsWith(`/${a}`)
}

export function isAtDefinition(lookup: Pick<CodeSymbolLookup, 'path' | 'line'>, location: CodeIntelLocation): boolean {
  return location.range.startLine === lookup.line && sameFile(lookup.path, location.path)
}

export interface ReferenceRow {
  path: string
  line: number
  preview: CodeIntelReferencePreview | null
}

export interface ReferenceGroup extends Omit<LocationParts, 'line'> {
  path: string
  rows: ReferenceRow[]
  isCurrentFile: boolean
}

export type ReferenceListItem =
  | { kind: 'header'; key: string; group: ReferenceGroup }
  | { kind: 'reference'; key: string; row: ReferenceRow; fileName: string }
  | { kind: 'toggle'; key: string; path: string; hiddenCount: number; isExpanded: boolean }
  | { kind: 'load-more'; key: string; remaining: number; isLoading: boolean; hasError: boolean }

export const REFERENCE_ROWS_PER_FILE = 5

export function groupReferences(references: CodeIntelReference[], currentPath: string): ReferenceGroup[] {
  const groups = new Map<string, ReferenceGroup>()
  for (const reference of references) {
    const label = locationLabel(reference)
    let group = groups.get(reference.path)
    if (!group) {
      group = {
        path: reference.path,
        dir: label.dir,
        name: label.name,
        rows: [],
        isCurrentFile: sameFile(currentPath, reference.path),
      }
      groups.set(reference.path, group)
    }
    if (!group.rows.some((row) => row.line === label.line)) {
      group.rows.push({ path: reference.path, line: label.line, preview: reference.preview })
    }
  }
  const ordered = [...groups.values()]
  for (const group of ordered) group.rows.sort((a, b) => a.line - b.line)
  return ordered.sort((a, b) => Number(b.isCurrentFile) - Number(a.isCurrentFile))
}

export function referenceListItems(
  groups: ReferenceGroup[],
  expandedFiles: ReadonlySet<string>,
  remaining: number,
  isLoading: boolean,
  error: string | null = null,
): ReferenceListItem[] {
  const items: ReferenceListItem[] = []
  for (const group of groups) {
    items.push({ kind: 'header', key: `header:${group.path}`, group })
    const isExpanded = expandedFiles.has(group.path)
    const rows = isExpanded ? group.rows : group.rows.slice(0, REFERENCE_ROWS_PER_FILE)
    for (const row of rows) {
      items.push({ kind: 'reference', key: `reference:${row.path}:${row.line}`, row, fileName: group.name })
    }
    if (group.rows.length > REFERENCE_ROWS_PER_FILE) {
      items.push({
        kind: 'toggle',
        key: `toggle:${group.path}`,
        path: group.path,
        hiddenCount: group.rows.length - REFERENCE_ROWS_PER_FILE,
        isExpanded,
      })
    }
  }
  if (remaining > 0) {
    items.push({ kind: 'load-more', key: 'load-more', remaining, isLoading, hasError: error !== null })
  }
  return items
}

export interface PreviewSegments {
  before: string
  match: string
  after: string
}

export function previewSegments(preview: CodeIntelReferencePreview): PreviewSegments {
  const start = Math.max(0, Math.min(preview.matchStart, preview.text.length))
  const end = Math.max(start, Math.min(preview.matchEnd, preview.text.length))
  return {
    before: preview.text.slice(0, start),
    match: preview.text.slice(start, end),
    after: preview.text.slice(end),
  }
}

export function referenceSummary(referenceCount: number, fileCount: number): string {
  const references = `${referenceCount} ${referenceCount === 1 ? 'reference' : 'references'}`
  return `${references} in ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`
}

export interface CardNotice {
  tone: 'muted' | 'warning'
  text: string
  command?: string
  action?: 'reindex' | 'retry'
}

export function cardNotice(result: CodeIntelSymbolResult | null, freshness: CodeIntelFreshness | null): CardNotice | null {
  if (!result) return null
  if (!result.ok) return { tone: 'warning', text: result.error }
  const language: CodeIntelLanguageStatus | null = result.language
  if (!language) return { tone: 'muted', text: 'No indexer covers this file type.' }
  switch (language.state) {
    case 'tool-missing':
      return {
        tone: 'muted',
        text: `${language.label} navigation needs ${language.toolName} on the host.`,
        command: language.installCommand,
      }
    case 'not-indexed':
      return language.detected
        ? null
        : { tone: 'muted', text: `No ${language.label} project markers at this root.`, action: 'reindex' }
    case 'indexing':
      return null
    case 'error':
      return { tone: 'warning', text: language.error ?? `The ${language.label} index failed to build.`, action: 'retry' }
    case 'stale':
      return { tone: 'muted', text: 'Index is older than the working tree; rebuilding.', action: 'reindex' }
    case 'ready':
      if (freshness === 'stale') return { tone: 'muted', text: 'This file changed since it was indexed; positions may drift.' }
      return null
  }
}
