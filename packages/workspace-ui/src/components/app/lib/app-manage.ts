import type { Component } from 'svelte'
import {
  Braces,
  CalendarClock,
  Folder,
  History,
  KeyRound,
  LayoutDashboard,
  MessagesSquare,
  Radio,
  Rocket,
  ScrollText,
  SlidersHorizontal,
  Webhook,
  Workflow,
} from '@lucide/svelte'
import type { AppState, AppSummary } from '@solus/contracts/apps'
import { APP_MANAGE_SECTIONS, type AppManageSection } from '../../../contexts/workspace/routing/route-registry'
import type { AppProblem } from './app-view'


const SECTION_LABELS = {
  overview: 'Overview',
  activity: 'Activity',
  workflows: 'Workflows',
  versions: 'Versions',
  deployment: 'Deployment',
  schedules: 'Schedules',
  webhooks: 'Webhooks',
  signals: 'Signals',
  secrets: 'Secrets',
  config: 'Config',
  files: 'Files',
  operations: 'Operations',
  sessions: 'Sessions',
} satisfies { [Section in AppManageSection]: string }

const SECTION_ICONS = {
  overview: LayoutDashboard,
  activity: ScrollText,
  workflows: Workflow,
  versions: History,
  deployment: Rocket,
  schedules: CalendarClock,
  webhooks: Webhook,
  signals: Radio,
  secrets: KeyRound,
  config: SlidersHorizontal,
  files: Folder,
  operations: Braces,
  sessions: MessagesSquare,
} satisfies { [Section in AppManageSection]: Component }

export interface AppManageSectionEntry {
  id: AppManageSection
  label: string
  icon: Component
}

function sectionEntry(id: AppManageSection): AppManageSectionEntry {
  return { id, label: SECTION_LABELS[id], icon: SECTION_ICONS[id] }
}

export function manageSectionIcon(section: AppManageSection): Component {
  return SECTION_ICONS[section]
}

export function manageSectionLabel(section: AppManageSection): string {
  return SECTION_LABELS[section]
}

export function manageSections(): AppManageSectionEntry[] {
  return APP_MANAGE_SECTIONS.map(sectionEntry)
}

export interface AppManageSectionGroup {
  label: string
  sections: AppManageSectionEntry[]
}

const SECTION_GROUPS: { label: string; sections: AppManageSection[] }[] = [
  { label: 'Run', sections: ['overview', 'activity', 'workflows', 'sessions'] },
  { label: 'Triggers', sections: ['schedules', 'webhooks', 'signals'] },
  { label: 'Build', sections: ['operations', 'versions', 'deployment'] },
  { label: 'Settings', sections: ['secrets', 'config', 'files'] },
]

export function manageSectionGroups(): AppManageSectionGroup[] {
  return SECTION_GROUPS.map((group) => ({ label: group.label, sections: group.sections.map(sectionEntry) }))
}

export interface AppManageSectionCount {
  count: number
  tone: AppProblem['tone'] | null
}

export type AppManageSectionCounts = { [Section in AppManageSection]?: AppManageSectionCount }

export function manageSectionCounts(
  app: Pick<AppSummary, 'failed24h' | 'operationCount' | 'latestVersion'>,
  state: Pick<AppState, 'descriptor' | 'secrets'> | undefined,
  problems: readonly Pick<AppProblem, 'section' | 'tone'>[],
): AppManageSectionCounts {
  const descriptor = state?.descriptor
  const plain = (count: number | undefined): AppManageSectionCount | undefined => (count ? { count, tone: null } : undefined)
  const counts: AppManageSectionCounts = {
    activity: app.failed24h > 0 ? { count: app.failed24h, tone: 'error' } : undefined,
    workflows: plain(descriptor?.workflows.length),
    schedules: plain(descriptor?.schedules.length),
    webhooks: plain(descriptor?.webhooks.length),
    signals: plain(descriptor?.signals.length),
    operations: plain(app.operationCount),
    versions: plain(app.latestVersion ?? undefined),
    secrets: plain(state?.secrets.length),
  }
  for (const section of APP_MANAGE_SECTIONS) {
    const own = problems.filter((problem) => problem.section === section)
    if (own.length === 0) continue
    counts[section] = { count: own.length, tone: own.some((problem) => problem.tone === 'error') ? 'error' : 'warning' }
  }
  return counts
}

export function manageSectionOf(requested: AppManageSection | undefined): AppManageSection {
  return requested ?? 'overview'
}

export function adjacentManageSection(current: AppManageSection, delta: 1 | -1): AppManageSection {
  const index = APP_MANAGE_SECTIONS.indexOf(current) + delta
  return APP_MANAGE_SECTIONS[Math.max(0, Math.min(APP_MANAGE_SECTIONS.length - 1, index))] ?? current
}
