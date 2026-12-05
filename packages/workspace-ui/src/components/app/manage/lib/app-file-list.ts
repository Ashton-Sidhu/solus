import type { AppFileView } from '@solus/contracts/apps'
import { formatFileSize } from '../../../files/lib/non-text-file'
import { appTime } from '../../lib/app-view'


export type FileSourceFilter = 'all' | 'uploaded' | 'written'
export type FileOrder = 'newest' | 'name' | 'largest'

export const FILE_ORDER_OPTIONS: { value: FileOrder; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'name', label: 'Name' },
  { value: 'largest', label: 'Largest first' },
]

export const FILE_PAGE = 50

export function fileSourceOptions(files: readonly AppFileView[]): { value: FileSourceFilter; label: string; count: number }[] {
  const uploaded = files.filter((file) => file.createdBy === 'ui').length
  return [
    { value: 'all', label: 'Any source', count: files.length },
    { value: 'uploaded', label: 'Uploaded', count: uploaded },
    { value: 'written', label: 'Written by the app', count: files.length - uploaded },
  ]
}

export function fileTypeOptions(files: readonly AppFileView[]): { value: string; label: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const file of files) {
    const name = fileTypeName(file)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const types = [...counts].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
  return [{ value: 'all', label: 'Any type', count: files.length }, ...types.map(([name, count]) => ({ value: name, label: name, count }))]
}

export interface FileFilter {
  source: FileSourceFilter
  type: string
}

export const ALL_FILES: FileFilter = { source: 'all', type: 'all' }

export function activeFileFilterCount(filter: FileFilter): number {
  return Number(filter.source !== 'all') + Number(filter.type !== 'all')
}

export function visibleFiles(files: readonly AppFileView[], query: string, filter: FileFilter, order: FileOrder): AppFileView[] {
  const needle = query.trim().toLowerCase()
  const shown = files.filter(
    (file) =>
      (filter.source === 'all' || (filter.source === 'uploaded') === (file.createdBy === 'ui')) &&
      (filter.type === 'all' || fileTypeName(file) === filter.type) &&
      (needle === '' || file.name.toLowerCase().includes(needle) || file.type.toLowerCase().includes(needle) || fileTypeName(file).toLowerCase().includes(needle)),
  )
  const compare: (a: AppFileView, b: AppFileView) => number =
    order === 'name'
      ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      : order === 'largest'
        ? (a, b) => b.size - a.size
        : (a, b) => b.createdAt - a.createdAt
  return shown.sort((a, b) => compare(a, b) || a.id.localeCompare(b.id))
}

export interface FileFigure {
  value: string
  detail: string
}

export function fileFigures(files: readonly AppFileView[], nowMs = Date.now()): { count: FileFigure; size: FileFigure; newest: FileFigure } | null {
  if (files.length === 0) return null
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const newest = files.reduce((best, file) => (file.createdAt > best.createdAt ? file : best))
  return {
    count: { value: String(files.length), detail: files.length === 1 ? 'file' : 'files' },
    size: { value: formatFileSize(total), detail: 'in total' },
    newest: { value: appTime(newest.createdAt, nowMs), detail: `newest, ${newest.name}` },
  }
}

function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : null
}

const TYPE_NAMES = new Map([['MD', 'Markdown'], ['TXT', 'Text'], ['JPG', 'JPEG'], ['HTM', 'HTML'], ['YML', 'YAML']])
const MEDIA_TYPE_NAMES = new Map([
  ['application/pdf', 'PDF'],
  ['text/csv', 'CSV'],
  ['text/markdown', 'Markdown'],
  ['text/plain', 'Text'],
  ['text/html', 'HTML'],
  ['application/json', 'JSON'],
  ['image/png', 'PNG'],
  ['image/jpeg', 'JPEG'],
  ['image/gif', 'GIF'],
  ['image/webp', 'WebP'],
  ['image/svg+xml', 'SVG'],
])

export function fileTypeName(file: Pick<AppFileView, 'name' | 'type'>): string {
  const known = MEDIA_TYPE_NAMES.get(file.type.split(';')[0]!.trim().toLowerCase())
  if (known) return known
  const extension = extensionOf(file.name)
  if (extension) return TYPE_NAMES.get(extension) ?? extension
  return file.type === 'application/octet-stream' || file.type === '' ? 'File' : file.type
}

export type FileTileTone = 'document' | 'data' | 'image' | 'markup' | 'plain'

export interface FileTypeTile {
  label: string
  tone: FileTileTone
}

export function fileTypeTile(file: Pick<AppFileView, 'name' | 'type'>): FileTypeTile {
  const type = file.type.toLowerCase()
  const extension = extensionOf(file.name)
  const label = (extension ?? (type.startsWith('image/') ? 'IMG' : 'FILE')).slice(0, 4)
  if (type === 'application/pdf' || extension === 'PDF') return { label: 'PDF', tone: 'document' }
  if (type.startsWith('image/')) return { label, tone: 'image' }
  if (type === 'text/csv' || type === 'application/json' || extension === 'CSV' || extension === 'JSON' || extension === 'XLSX') return { label, tone: 'data' }
  if (type === 'text/html' || extension === 'HTML' || extension === 'XML') return { label, tone: 'markup' }
  return { label, tone: 'plain' }
}

export function fileSourceText(createdBy: AppFileView['createdBy']): string {
  return createdBy === 'ui' ? 'Uploaded' : 'Written by the app'
}

const ORIGIN_TEXT = {
  ui: 'uploaded',
  agent: 'written by an agent',
  schedule: 'written by a schedule',
  webhook: 'written by a webhook',
  workflow: 'written by a workflow',
  model: 'written by a model call',
} satisfies { [Kind in AppFileView['createdBy']]: string }

export function fileOriginText(file: Pick<AppFileView, 'name' | 'type' | 'createdBy'>): string {
  return `${fileTypeName(file)} · ${ORIGIN_TEXT[file.createdBy]}`
}

const DAY = 86_400_000

export function fileAddedText(at: number, nowMs: number): string {
  if (nowMs - at < DAY) return appTime(at, nowMs)
  const date = new Date(at)
  const sameYear = date.getFullYear() === new Date(nowMs).getFullYear()
  return date.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}

export function fileAddedLongText(at: number, nowMs: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date(nowMs).toDateString()) return `Today, ${time}`
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`
}

export function shortFileId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 6)}…${id.slice(-3)}`
}
