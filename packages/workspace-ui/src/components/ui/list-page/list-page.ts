
import type { ChevronRight } from '@lucide/svelte'
import { z } from 'zod'
import { CheckCircleFillIcon, DotFillIcon, XCircleFillIcon } from '../octicons'

export interface ListProjectOption {
  key: string
  projectKey: string
  serverId: string
  label: string
  available: boolean
  unavailableNote?: string
  localOnly?: boolean
  removable?: boolean
}

export const PROJECT_ROWS_BEFORE_SEARCH = 6

export function busyProjectsFirst<Project extends ListProjectOption & { count?: number }>(
  projects: readonly Project[],
  keptKeys: ReadonlySet<string>,
): { shown: Project[]; hiddenCount: number } {
  const ranked = projects.toSorted((a, b) => (b.count ?? 0) - (a.count ?? 0))
  const kept = (project: Project) => (project.count ?? 0) > 0 || keptKeys.has(project.key)
  let room = PROJECT_ROWS_BEFORE_SEARCH - ranked.filter(kept).length
  const shown: Project[] = []
  for (const project of ranked) {
    if (kept(project)) shown.push(project)
    else if (room > 0) {
      shown.push(project)
      room -= 1
    }
  }
  return { shown, hiddenCount: projects.length - shown.length }
}

export type ListTint = 'info' | 'neutral' | 'primary' | 'running' | 'success' | 'warning' | 'failure'

export interface ListPerson {
  id: string
  initials: string
  name?: string
  avatarUrl?: string
  fallback?: 'solus'
}

export interface ListChipSpec {
  iconOnly?: boolean
  statusIcon?: ListIcon
  pulsing?: boolean
  label: string
  labelColor?: string
  tint?: ListTint
  emphasis?: 'strong'
  mono?: boolean
  icon?: ListIcon
}

export interface ListRevealSpec {
  label: string
  title?: string
  lead?: string
}

export interface ListChecksSpec {
  state: 'passing' | 'pending' | 'failing' | 'none'
  label: string
}

export function checksChip(checks: ListChecksSpec): ListChipSpec | null {
  switch (checks.state) {
    case 'passing':
      return { label: checks.label, tint: 'success', emphasis: 'strong', icon: CheckCircleFillIcon }
    case 'pending':
      return { label: checks.label, tint: 'running', icon: DotFillIcon }
    case 'failing':
      return { label: checks.label, tint: 'failure', emphasis: 'strong', icon: XCircleFillIcon }
    case 'none':
      return null
  }
}

export interface ListChurnSpec {
  additions: number
  deletions: number
}

export type ListSourceId = 'github' | 'linear' | 'jira' | 'local'

export interface ListRowSource {
  id: ListSourceId
  title: string
}

export interface ListRowPlace {
  project: string | null
  host: string | null
}

export interface ListRowSpec {
  key: string
  ident: string
  source?: ListRowSource
  title: string
  chips: ListChipSpec[]
  place?: ListRowPlace
  reveal?: ListRevealSpec
  checks?: ListChecksSpec
  meta: string
  churn?: ListChurnSpec
  people: ListPerson[]
  time: string
  timeTitle?: string
}

export interface ListGroupSpec<Row extends ListRowSpec = ListRowSpec> {
  key: string
  label: string
  rows: Row[]
}

export interface ListSummaryStat {
  label: string
  tint?: ListTint
}

export type ListIcon = typeof ChevronRight

export interface ListScopeOption {
  value: string
  projectKey: string
  label: string
  count: number
}


export interface ListFilterSpec {
  key: string
  label: string
  icon?: ListIcon
  count?: number
  active: boolean
  toggle: () => void
}

export interface ListStatusOption {
  value: string
  label: string
  count: number
}

export function updateListStatusSelection(
  options: readonly ListStatusOption[],
  selected: readonly string[],
  value: string,
  checked: boolean,
): string[] {
  const next = new Set(selected)
  if (checked) next.add(value)
  else next.delete(value)
  return options.map((option) => option.value).filter((status) => next.has(status))
}

const timestampSchema = z.union([z.number(), z.string().transform((value) => Date.parse(value))])

export function compactRelativeTime(at: number | string | undefined, now: number): string {
  const parsed = timestampSchema.safeParse(at)
  const ms = parsed.success ? parsed.data : NaN
  if (!Number.isFinite(ms)) return ''
  const seconds = Math.max(0, Math.round((now - ms) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  const weeks = Math.round(days / 7)
  if (weeks < 52) return `${weeks}w`
  return '1y+'
}

export function syncLabel(
  syncedAt: number | null | undefined,
  now: number,
  fromCache = false,
): string {
  if (!syncedAt) return 'Refresh'
  const age = compactRelativeTime(syncedAt, now)
  if (fromCache) return age === 'now' ? 'offline copy' : `offline copy from ${age} ago`
  return age === 'now' ? 'synced just now' : `synced ${age} ago`
}

export function compactCount(value: number): string {
  if (value < 1000) return `${value}`
  const thousands = Math.round(value / 100) / 10
  return thousands < 1000 ? `${thousands}k` : `${Math.round(value / 100_000) / 10}M`
}

export function absoluteTime(at: number | string | undefined): string | undefined {
  const parsed = timestampSchema.safeParse(at)
  const ms = parsed.success ? parsed.data : NaN
  if (!Number.isFinite(ms)) return undefined
  return new Date(ms).toLocaleString()
}

const AVATAR_TINTS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'] as const

export function avatarTint(personId: string): string {
  let hash = 0
  for (let i = 0; i < personId.length; i++) {
    hash = (hash * 31 + personId.charCodeAt(i)) | 0
  }
  return AVATAR_TINTS[Math.abs(hash) % AVATAR_TINTS.length]
}

export function initialsFor(nameOrLogin: string): string {
  const words = nameOrLogin
    .split(/[\s_\-.]+/)
    .map((word) => word.trim())
    .filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

export function personFrom(login: string, name?: string, avatarUrl?: string): ListPerson {
  return { id: login, initials: initialsFor(name || login), name: name || login, avatarUrl }
}

export interface ListChipSkin {
  background: string
  color: string
  boxShadow: string
}

export function chipSkin(
  tint: ListTint | undefined,
  emphasis?: ListChipSpec['emphasis'],
): ListChipSkin {
  switch (tint) {
    case 'info':
      return {
        background: 'color-mix(in oklch, var(--color-blue-500) 13%, transparent)',
        color: 'color-mix(in oklch, var(--color-blue-500) 70%, var(--foreground))',
        boxShadow: 'none',
      }
    case 'primary':
    case 'running':
      return {
        background: 'color-mix(in oklch, var(--primary) 13%, transparent)',
        color: 'color-mix(in oklch, var(--primary) 82%, var(--foreground))',
        boxShadow: 'none',
      }
    case 'success':
      return {
        background: `color-mix(in oklch, var(--success) ${emphasis === 'strong' ? 19 : 15}%, transparent)`,
        color:
          emphasis === 'strong'
            ? 'var(--success)'
            : 'color-mix(in oklch, var(--success) 62%, var(--foreground))',
        boxShadow: 'none',
      }
    case 'warning':
      return {
        background: 'color-mix(in oklch, var(--warning) 17%, transparent)',
        color: 'color-mix(in oklch, var(--warning) 55%, var(--foreground))',
        boxShadow: 'none',
      }
    case 'failure':
      return {
        background: `color-mix(in oklch, var(--failure) ${emphasis === 'strong' ? 17 : 13}%, transparent)`,
        color:
          emphasis === 'strong'
            ? 'var(--failure)'
            : 'color-mix(in oklch, var(--failure) 70%, var(--foreground))',
        boxShadow: 'none',
      }
    default:
      return {
        background: 'transparent',
        color: 'var(--muted-foreground)',
        boxShadow: '0 0 0 .5px color-mix(in oklch, var(--foreground) 13%, transparent)',
      }
  }
}

export function statTintColor(tint: ListTint | undefined): string | undefined {
  switch (tint) {
    case 'running':
    case 'primary':
      return 'color-mix(in oklch, var(--running) 58%, var(--foreground))'
    case 'warning':
      return 'color-mix(in oklch, var(--warning) 58%, var(--foreground))'
    case 'success':
      return 'color-mix(in oklch, var(--success) 58%, var(--foreground))'
    case 'failure':
      return 'color-mix(in oklch, var(--failure) 58%, var(--foreground))'
    default:
      return undefined
  }
}

export const LIST_GROUP_HEADER_HEIGHT = 36

export interface SubPageTrailSegment {
  label: string
  onOpen?: () => void
}

export interface SubPageStepper {
  onPrevious: (() => void) | null
  onNext: (() => void) | null
  itemLabel: string
  position?: number
  total?: number
  previousHint?: string
  nextHint?: string
}
