
export const CODE_INTEL_LANGUAGES = ['typescript', 'python', 'go', 'rust'] as const
export type CodeIntelLanguage = (typeof CODE_INTEL_LANGUAGES)[number]

export interface CodeIntelRange {
  startLine: number
  startCharacter: number
  endLine: number
  endCharacter: number
}

export interface CodeIntelLocation {
  path: string
  range: CodeIntelRange
}

export interface CodeIntelReferencePreview {
  text: string
  matchStart: number
  matchEnd: number
}

export interface CodeIntelReference extends CodeIntelLocation {
  preview: CodeIntelReferencePreview | null
}

export type CodeIntelExternalDocumentation =
  | { provider: 'mdn'; kind: 'article'; article: MdnArticlePath }
  | { provider: 'mdn'; kind: 'search'; query: string }

export type MdnArticlePath = string

export interface CodeIntelDocsSummary {
  title: string
  summary: string
  url: string
}

export interface CodeIntelDocsRequest {
  reference: CodeIntelExternalDocumentation
}

export type CodeIntelDocsResult = { ok: true; docs: CodeIntelDocsSummary } | { ok: false; error: string }

export interface CodeIntelSymbolRequest {
  cwd?: string
  path: string
  line: number
  character: number
}

export const CODE_INTEL_REFERENCE_PAGE_SIZE = 100

export interface CodeIntelReferencesRequest {
  cwd?: string
  language: CodeIntelLanguage
  symbol: string
  offset: number
}

export type CodeIntelSymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'struct'
  | 'enum'
  | 'trait'
  | 'type'
  | 'variable'
  | 'constant'
  | 'property'
  | 'parameter'
  | 'module'
  | 'macro'
  | 'symbol'

export interface CodeIntelSymbol {
  symbol: string
  name: string
  kind: CodeIntelSymbolKind
  language: CodeIntelLanguage
  documentation: string[]
  externalDocumentation: CodeIntelExternalDocumentation | null
  definition: CodeIntelLocation | null
  references: CodeIntelReference[]
  referenceCount: number
  referenceFileCount: number
}

export type CodeIntelIndexState =
  | 'tool-missing'
  | 'not-indexed'
  | 'indexing'
  | 'ready'
  | 'stale'
  | 'error'

export interface CodeIntelLanguageStatus {
  language: CodeIntelLanguage
  label: string
  detected: boolean
  toolName: string
  toolInstalled: boolean
  installCommand: string
  state: CodeIntelIndexState
  indexedAt: number | null
  documentCount: number
  error: string | null
}

export interface CodeIntelStatus {
  root: string | null
  languages: CodeIntelLanguageStatus[]
}

export interface CodeIntelStatusRequest {
  cwd?: string
}

export interface CodeIntelReindexRequest {
  cwd?: string
  language?: CodeIntelLanguage
}

export interface CodeIntelInstallRequest {
  language: CodeIntelLanguage
}

export type CodeIntelFreshness = 'fresh' | 'stale'

export type CodeIntelSymbolResult =
  | {
      ok: true
      symbol: CodeIntelSymbol | null
      language: CodeIntelLanguageStatus | null
      freshness: CodeIntelFreshness
    }
  | { ok: false; error: string }

export type CodeIntelReferencesResult =
  | {
      ok: true
      references: CodeIntelReference[]
      referenceCount: number
      nextOffset: number | null
    }
  | { ok: false; error: string }

export type CodeIntelReindexResult =
  | { ok: true; status: CodeIntelStatus }
  | { ok: false; error: string }

export type CodeIntelInstallResult =
  | { ok: true; status: CodeIntelStatus }
  | { ok: false; error: string }
