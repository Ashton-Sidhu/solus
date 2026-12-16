import { GENERIC_MIME_TYPES } from './image'
import { mediaMimeTypeFromExtension, audioMimeTypeFromExtension } from './mediaPreview'
import { videoMimeType } from './video'

export type FilePreviewKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'html'
  | 'markdown'
  | 'mermaid'
  | 'font'
  | 'archive'
  | 'sqlite'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'rtf'
  | 'epub'
  | 'ipynb'
  | 'text'
  | 'unsupported'

const TEXT_EXTENSIONS = new Set(`
  txt log json jsonc yaml yml toml ini conf config cfg env csv tsv xml properties lock diff patch
  tf tfvars hcl proto thrift capnp fbs avsc pbtxt textproto kdl ron hjson dhall prisma cue jsonnet libsonnet rego
  css scss sass less js jsx mjs cjs ts tsx mts cts vue svelte astro graphql gql code-workspace
  py pyi rb rake gemspec podspec erb go rs swift kt kts java php sql r lua ex exs erl hrl dart nix pl pm
  sh bash zsh fish ksh csh tcl awk sed nu ps1 bat cmd vim lisp scm rkt el
  c h cc cpp hpp cxx hxx hh ipp tpp inl m mm xcconfig pbxproj entitlements
  cs csproj fsproj vbproj props targets sln xaml resx vb
  hs lhs purs lean agda idr tla clj cljs cljc edn scala sc sbt groovy fs fsi fsx ml mli elm cabal
  zig jl nim cr gleam sol gd gdshader glsl vert frag wgsl hlsl metal
  cmake mk mak ninja gn gni bp gradle bzl bazel
  v sv vhd vhdl s asm f90 f f95 f03 f08 for d pas ada adb ads cob cbl
  hbs handlebars mustache njk liquid pug haml slim twig ejs eex heex leex jinja j2
  vtt ass ics vcf tex latex texi texinfo bib rst adoc org rmd qmd typ cls sty textile pod rdoc
`.trim().split(/\s+/))

const TEXT_FILE_NAMES = new Set(`
  .node-version .python-version .ruby-version .tool-versions .java-version .go-version
  .terraform-version .bazelversion .php-version .swift-version notice authors contributors changelog
  build workspace meson.build snakefile earthfile dangerfile guardfile capfile cartfile berksfile project.godot
`.trim().split(/\s+/))

function hasTextName(name: string, extension: string): boolean {
  if (TEXT_EXTENSIONS.has(extension.slice(1))) return true
  const basename = name.split(/[\\/]/).at(-1) ?? ''
  return TEXT_FILE_NAMES.has(basename) ||
    /^(dockerfile|makefile|gemfile|rakefile|fastfile|appfile|license|readme|\.gitignore|\.gitattributes|\.editorconfig|\.env)(\.|$)/.test(basename)
}

function hasTextMime(mime: string, extension: string): boolean {
  return mime.startsWith('text/') ||
    (extension === '.tsx' && mime === 'application/x-tiled-tsx') ||
    (extension === '.code-workspace' && mime === 'application/x-code-workspace') ||
    /^application\/(json|.*\+json|xml|.*\+xml|javascript|x-javascript|typescript|yaml|x-yaml|toml|sql|node)$/.test(mime) ||
    /^application\/x-(shellscript|fishscript|perl|awk|csh|powershell|bat|sql|sh|httpd-php|tcl|tex|latex|texinfo|nuscript|cue|gdscript|godot-shader|godot-project)$/.test(mime)
}

export function filePreviewKind(
  file: { readonly name: string; readonly mimeType?: string },
  options?: { readonly richDocuments?: boolean },
): FilePreviewKind {
  const mime = file.mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const name = file.name.toLowerCase()
  const extension = name.slice(name.lastIndexOf('.'))
  const generic = !mime || GENERIC_MIME_TYPES.has(mime) || mime === 'text/plain'
  const richDocuments = options?.richDocuments !== false
  const office = richDocuments ? officePreviewKind(file) : null
  if (office) return office
  const binary = binaryPreviewKind(file)
  if (binary) return binary
  if (mime === 'application/pdf') return 'pdf'
  if (
    (/^\.(jsonl|ndjson|json5|srt|smi|sami|coffee|litcoffee)$/.test(extension) &&
      (generic || mime.startsWith('text/'))) ||
    /^application\/((x-)?(ndjson|jsonl|jsonlines|json5|subrip|sami|coffeescript)|vnd\.coffeescript)$/.test(mime)
  ) return 'text'
  if (mime === 'text/html') return 'html'
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown'
  if (richDocuments && mime === 'text/vnd.mermaid') return 'mermaid'
  if (richDocuments && mime.startsWith('font/')) return 'font'
  if (
    richDocuments &&
    extension === '.otf' &&
    mime === 'application/vnd.oasis.opendocument.formula-template'
  )
    return 'font'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/') && !generic) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (extension === '.mdx' && mime === 'application/x-genesis-32x-rom') return 'markdown'
  if (generic) {
    if (extension === '.pdf') return 'pdf'
    if (/^\.html?$/.test(extension)) return 'html'
    if (/^\.(md|markdown|mdown|mkd|mdx)$/.test(extension)) return 'markdown'
    if (richDocuments && /^\.(mmd|mermaid)$/.test(extension)) return 'mermaid'
    if (richDocuments && isWorkspaceFontPreviewPath(name)) return 'font'
    if (richDocuments && extension === '.rtf') return 'text'
    const media = mediaMimeTypeFromExtension(extension)
    if (media?.startsWith('image/')) return 'image'
    if (media?.startsWith('video/')) return 'video'
    if (audioMimeTypeFromExtension(extension) !== null) return 'audio'
    if (hasTextName(name, extension)) return 'text'
  }
  return hasTextMime(mime, extension) ? 'text' : 'unsupported'
}

const BINARY_MIME_TYPES = new Map([
  ['.zip', 'application/zip'],
  ['.jar', 'application/java-archive'],
  ['.tar', 'application/x-tar'],
  ['.gz', 'application/gzip'],
  ['.tgz', 'application/gzip'],
  ['.sqlite', 'application/vnd.sqlite3'],
  ['.sqlite3', 'application/vnd.sqlite3'],
  ['.db', 'application/vnd.sqlite3'],
])

function binaryPreviewKind(file: {
  readonly name: string
  readonly mimeType?: string
}): 'archive' | 'sqlite' | null {
  const mime = file.mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (['application/vnd.sqlite3', 'application/x-sqlite3', 'application/x-sqlite'].includes(mime))
    return 'sqlite'
  if (
    [
      'application/zip',
      'application/x-zip-compressed',
      'application/java-archive',
      'application/x-java-archive',
      'application/x-tar',
      'application/gzip',
      'application/x-gzip',
      'application/x-compressed-tar',
    ].includes(mime)
  )
    return 'archive'
  if (mime && !GENERIC_MIME_TYPES.has(mime) && mime !== 'text/plain') return null
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  const inferred = BINARY_MIME_TYPES.get(extension)
  return inferred === 'application/vnd.sqlite3' ? 'sqlite' : inferred ? 'archive' : null
}

export const FILE_TEXT_PREVIEW_MAX_BYTES = 1024 * 1024

const OFFICE_MIME_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',
  ipynb: 'application/x-ipynb+json',
} as const

type OfficePreviewKind = keyof typeof OFFICE_MIME_TYPES

function officePreviewKind(file: {
  readonly name: string
  readonly mimeType?: string
}): OfficePreviewKind | null {
  const mime = file.mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mime === 'text/rtf') return 'rtf'
  for (const kind of Object.keys(OFFICE_MIME_TYPES) as OfficePreviewKind[]) {
    if (mime === OFFICE_MIME_TYPES[kind]) return kind
    if (
      (!mime ||
        GENERIC_MIME_TYPES.has(mime) ||
        mime === 'text/plain' ||
        ((kind === 'docx' || kind === 'xlsx' || kind === 'pptx') &&
          (mime === 'application/x-ole-storage' || mime === 'application/cdfv2')) ||
        (kind === 'ipynb' && mime === 'application/json')) &&
      file.name.toLowerCase().endsWith(`.${kind}`)
    )
      return kind
  }
  return null
}

export function decodeFilePreviewText(bytes: Uint8Array, truncated = false) {
  const bounded = bytes.subarray(0, FILE_TEXT_PREVIEW_MAX_BYTES)
  if (bounded.some((byte) => byte === 0))
    throw new Error('This file contains binary data and cannot be shown as text.')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    return {
      text: decoder.decode(bounded, { stream: truncated || bytes.length > bounded.length }),
      truncated: truncated || bytes.length > bounded.length,
    }
  } catch {
    throw new Error('This file is not UTF-8 text. Open it in another app to view its contents.')
  }
}

const WORKSPACE_BROWSER_PREVIEW_EXTENSIONS = ['.htm', '.html', '.pdf'] as const

const BROWSER_MIME_TYPE_BY_EXTENSION = new Map([
  ['.htm', 'text/html'],
  ['.html', 'text/html'],
  ['.pdf', 'application/pdf'],
])

const FONT_MIME_TYPE_BY_EXTENSION = new Map([
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
])

function isWorkspaceFontPreviewPath(path: string): boolean {
  return /\.(ttf|otf|woff2?)$/i.test(path)
}

export function hostPreviewMimeTypeFromExtension(extension: string): string | null {
  if (!/^\.[a-z0-9-]+$/i.test(extension)) return null
  return (
    mediaMimeTypeFromExtension(extension) ??
    audioMimeTypeFromExtension(extension) ??
    BROWSER_MIME_TYPE_BY_EXTENSION.get(extension.toLowerCase()) ??
    FONT_MIME_TYPE_BY_EXTENSION.get(extension.toLowerCase()) ??
    BINARY_MIME_TYPES.get(extension.toLowerCase()) ??
    (Object.hasOwn(OFFICE_MIME_TYPES, extension.toLowerCase().slice(1))
      ? OFFICE_MIME_TYPES[extension.toLowerCase().slice(1) as OfficePreviewKind]
      : null) ??
    null
  )
}

function hasPreviewExtension(path: string, extensions: ReadonlyArray<string>): boolean {
  const literalPath = path.toLowerCase()
  return extensions.some((extension) => literalPath.endsWith(extension))
}

export function isWorkspaceBrowserPreviewPath(path: string): boolean {
  return hasPreviewExtension(path, WORKSPACE_BROWSER_PREVIEW_EXTENSIONS)
}

export function isWorkspaceVideoPreviewPath(path: string): boolean {
  return videoMimeType({ name: path, mimeType: '' }) !== null
}
