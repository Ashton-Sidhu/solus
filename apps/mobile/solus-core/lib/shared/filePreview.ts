import { textEncodingOf } from '@solus/contracts/text-encoding'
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

export function filePreviewKind(
  file: { readonly name: string; readonly mimeType?: string },
  options?: { readonly richDocuments?: boolean },
): FilePreviewKind {
  const mime = file.mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const name = file.name.toLowerCase()
  const extension = name.slice(name.lastIndexOf('.'))
  const generic = !mime || GENERIC_MIME_TYPES.has(mime) || mime === 'text/plain'
  const richDocuments = options?.richDocuments !== false
  const office = officePreviewKind(file)
  if (office) {
    if (richDocuments) return office
    return office === 'ipynb' || mime.startsWith('text/') ? 'text' : 'unsupported'
  }
  const binary = binaryPreviewKind(file)
  if (binary) return binary
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'text/html') return 'html'
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown'
  if (richDocuments && mime === 'text/vnd.mermaid') return 'mermaid'
  if (mime.startsWith('font/')) return richDocuments ? 'font' : 'unsupported'
  if (extension === '.otf' && mime === 'application/vnd.oasis.opendocument.formula-template')
    return richDocuments ? 'font' : 'unsupported'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/') && !generic) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (extension === '.mdx' && mime === 'application/x-genesis-32x-rom') return 'markdown'
  if (generic) {
    if (extension === '.pdf') return 'pdf'
    if (/^\.html?$/.test(extension)) return 'html'
    if (/^\.(md|markdown|mdown|mkd|mdx)$/.test(extension)) return 'markdown'
    if (richDocuments && /^\.(mmd|mermaid)$/.test(extension)) return 'mermaid'
    if (isWorkspaceFontPreviewPath(name)) return richDocuments ? 'font' : 'unsupported'
    const media = mediaMimeTypeFromExtension(extension)
    if (media?.startsWith('image/')) return 'image'
    if (media?.startsWith('video/')) return 'video'
    if (audioMimeTypeFromExtension(extension) !== null) return 'audio'
  }
  return 'text'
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

const OFFICE_ALIAS_TYPES = new Map<string, { kind: OfficePreviewKind; mime: string }>([
  ['.docm', { kind: 'docx', mime: 'application/vnd.ms-word.document.macroenabled.12' }],
  ['.xlsm', { kind: 'xlsx', mime: 'application/vnd.ms-excel.sheet.macroenabled.12' }],
  ['.pptm', { kind: 'pptx', mime: 'application/vnd.ms-powerpoint.presentation.macroenabled.12' }],
  ['.ppsx', { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' }],
  ['.potx', { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.template' }],
  ['.ppsm', { kind: 'pptx', mime: 'application/vnd.ms-powerpoint.slideshow.macroenabled.12' }],
  ['.potm', { kind: 'pptx', mime: 'application/vnd.ms-powerpoint.template.macroenabled.12' }],
  ['.dotx', { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' }],
  ['.xltx', { kind: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template' }],
])

function isUndeclared(mime: string): boolean {
  return !mime || GENERIC_MIME_TYPES.has(mime) || mime === 'text/plain'
}

function isOleContainer(mime: string): boolean {
  return mime === 'application/x-ole-storage' || mime === 'application/cdfv2'
}

function officePreviewKind(file: {
  readonly name: string
  readonly mimeType?: string
}): OfficePreviewKind | null {
  const mime = file.mimeType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mime === 'text/rtf') return 'rtf'
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  for (const [aliasExtension, type] of OFFICE_ALIAS_TYPES) {
    if (mime === type.mime) return type.kind
    if (extension === aliasExtension && (isUndeclared(mime) || isOleContainer(mime))) return type.kind
  }
  for (const kind of Object.keys(OFFICE_MIME_TYPES) as OfficePreviewKind[]) {
    if (mime === OFFICE_MIME_TYPES[kind]) return kind
    if (
      (isUndeclared(mime) ||
        ((kind === 'docx' || kind === 'xlsx' || kind === 'pptx') && isOleContainer(mime)) ||
        (kind === 'ipynb' && mime === 'application/json')) &&
      file.name.toLowerCase().endsWith(`.${kind}`)
    )
      return kind
  }
  return null
}

export class FilePreviewDecodeError extends Error {
  constructor(readonly code: 'text-binary' | 'text-not-utf8') {
    super(
      code === 'text-binary'
        ? 'This file contains binary data and cannot be shown as text.'
        : 'This file is not UTF-8 text. Open it in another app to view its contents.',
    )
    this.name = 'FilePreviewDecodeError'
  }
}

export function decodeFilePreviewText(bytes: Uint8Array, truncated = false) {
  const bounded = bytes.subarray(0, FILE_TEXT_PREVIEW_MAX_BYTES)
  const isTruncated = truncated || bytes.length > bounded.length
  const encoding = textEncodingOf(bounded)
  if (encoding === 'binary') throw new FilePreviewDecodeError('text-binary')
  let text: string
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bounded, { stream: isTruncated })
  } catch {
    throw new FilePreviewDecodeError(encoding === 'utf-8' ? 'text-not-utf8' : 'text-binary')
  }
  if (text.includes('\0')) throw new FilePreviewDecodeError('text-binary')
  return { text, truncated: isTruncated }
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
    OFFICE_ALIAS_TYPES.get(extension.toLowerCase())?.mime ??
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
