import type { AgentId, HostOperatingSystem } from '@solus/contracts/types'
import type { SidebarSessionChild } from '../../../contexts/workspace/session-sidebar.store.svelte'
import type { PrChip, PrChoice, SidebarSession } from './sidebar-rows'

export interface SidebarRowPreview {
  readonly task: SidebarSession
  readonly sessions: SidebarSessionChild[]
  readonly nestedSessions: SidebarSessionChild[]
  readonly prChip: PrChip | null
  readonly prChoices: PrChoice[]
  readonly isCurrent: boolean
  readonly isWorking: boolean
  readonly host: SidebarRowSampleHost
}

export function clampPreviewWidth(width: number, min: number, room: number): number | null {
  return width >= room ? null : Math.max(min, Math.round(width))
}

export interface SidebarRowSampleHost {
  readonly label: string
  readonly os?: HostOperatingSystem
  readonly cloud: boolean
}

export interface SidebarRowPreviewOptions {
  readonly severalHosts: boolean
  readonly seed: number
}

const MINUTE = 60_000

const THIS_DEVICE: SidebarRowSampleHost = { label: 'Local', cloud: false }
const OTHER_HOSTS: readonly SidebarRowSampleHost[] = [
  { label: 'build-box', os: 'linux', cloud: false },
  { label: 'Cloud machine', cloud: true },
  { label: 'studio-mac', os: 'macos', cloud: false },
]

interface SampleState {
  readonly id: string
  readonly status: SidebarSession['status']
  readonly attention: SidebarSession['attention']
  readonly unread?: boolean
  readonly woke?: boolean
}

const STATES: readonly SampleState[] = [
  { id: 'working', status: 'running', attention: 'running' },
  { id: 'asking', status: 'question', attention: 'awaiting' },
  { id: 'finished', status: 'idle', attention: 'unread', unread: true },
  { id: 'approval', status: 'approval', attention: 'approval' },
  { id: 'woke', status: 'idle', attention: null, woke: true },
  { id: 'quiet', status: 'idle', attention: null },
]

interface SampleWork {
  readonly title: string
  readonly project: string
  readonly branch: string
  readonly pr: { readonly number: number; readonly title: string; readonly state: PrChip['state'] } | null
  readonly provider: AgentId
}

const WORK: readonly SampleWork[] = [
  { title: 'Keep host selection stable after a reconnect', project: 'solus', branch: 'fix/host-selection', pr: null, provider: 'claude-code' },
  { title: 'Choose a cache key for transcript pages', project: 'solus', branch: 'perf/transcript-cache', pr: { number: 482, title: 'perf: cache transcript pages', state: 'open' }, provider: 'codex' },
  { title: 'Write the release notes for the sidebar row layout', project: 'docs', branch: 'docs/release-notes', pr: { number: 479, title: 'docs: sidebar row layout', state: 'merged' }, provider: 'claude-code' },
  { title: 'Upgrade the editor to the new schema', project: 'site', branch: 'chore/editor-schema', pr: { number: 486, title: 'chore: editor schema', state: 'draft' }, provider: 'codex' },
  { title: 'Review the onboarding copy', project: 'site', branch: 'copy/onboarding', pr: null, provider: 'claude-code' },
  { title: 'Audit the settings sync for stale writes', project: 'solus-cloud', branch: 'main', pr: null, provider: 'codex' },
]

const MORE_TITLES = [
  'Fix the flaky deploy check',
  'Rename the settings sections',
  'Add a retry to the webhook sender',
  'Split the transcript parser',
  'Make the tab strip keyboard-first',
  'Trace the slow host reconnect',
]
const PR_STATES: readonly (PrChip['state'] | null)[] = [null, 'open', 'merged', 'draft', 'checksFailing', null]
const PROVIDERS: readonly AgentId[] = ['claude-code', 'codex']

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)]
}

function workFor(seed: number): SampleWork[] {
  if (seed === 0) return [...WORK]
  const next = random(seed)
  const titles = [...WORK.map((work) => work.title), ...MORE_TITLES].sort(() => next() - 0.5)
  return WORK.map((work, index) => {
    const prState = pick(next, PR_STATES)
    return {
      title: titles[index],
      project: pick(next, WORK).project,
      branch: work.branch,
      pr: prState ? { number: 400 + Math.floor(next() * 200), title: titles[index], state: prState } : null,
      provider: pick(next, PROVIDERS),
    }
  })
}

function sampleTask(state: SampleState, work: SampleWork, now: number): SidebarSession {
  const running = state.attention === 'running'
  return {
    id: `preview-${state.id}`,
    key: `preview-${state.id}`,
    title: work.title,
    projectLabel: work.project,
    projectKey: `preview:${work.project}`,
    groupKey: `preview:${work.project}`,
    status: state.status,
    attention: state.attention,
    branchName: work.branch,
    serverId: null,
    unread: state.unread === true,
    createdAt: now - 3 * 60 * MINUTE,
    worktreePath: `~/code/${work.project}`,
    runStartedAt: running ? now - 4 * MINUTE : 0,
    lifecycle: 'active',
    completedAt: 0,
    snoozedUntil: 0,
    snoozeNote: null,
    lastReadAt: 0,
    woke: state.woke === true,
    tabIds: [],
  }
}

function sampleChild(task: SidebarSession, label: string, attention: SidebarSessionChild['attention'], provider: AgentId): SidebarSessionChild {
  return {
    branchName: task.branchName,
    label,
    attention,
    unread: false,
    serverId: null,
    provider,
    runStartedAt: task.runStartedAt,
    lastActivityAt: 0,
  }
}

export function sidebarRowPreviews(now: number, options: SidebarRowPreviewOptions): SidebarRowPreview[] {
  const works = workFor(options.seed)
  return STATES.map((state, index) => {
    const work = works[index]
    const task = sampleTask(state, work, now)
    if (state.id === 'working') task.linkedTask = { taskId: 'preview-issue-12', title: work.title, others: 2, badge: '+3', category: 'active' }
    if (state.id === 'approval') task.linkedTask = { taskId: 'preview-issue-7', title: work.title, others: 0, badge: 'PROJ-7', category: 'open' }
    const own = sampleChild(task, task.title, state.attention, work.provider)
    if (state.id === 'working') own.earlierProviders = [work.provider === 'codex' ? 'claude-code' : 'codex']
    const nestedSessions = state.id === 'working' ? [sampleChild(task, 'Run the reconnect tests', 'running', work.provider)] : []
    return {
      task,
      sessions: [own],
      nestedSessions,
      prChip: work.pr ? { number: work.pr.number, count: 1, state: work.pr.state } : null,
      prChoices: work.pr ? [{ number: work.pr.number, targetScope: 'preview', title: work.pr.title, url: null, pullRequest: null }] : [],
      isCurrent: state.id === 'asking',
      isWorking: state.id === 'working',
      host: options.severalHosts && index > 0 ? OTHER_HOSTS[(index - 1) % OTHER_HOSTS.length] : THIS_DEVICE,
    }
  })
}

export function sidebarRowPinnedPreviews(): SidebarSession[] {
  const quiet = STATES[STATES.length - 1]
  return [
    sampleTask({ ...quiet, id: 'pinned-demo' }, { ...WORK[0], title: 'Create the cloud demo user', project: 'solus' }, 0),
    sampleTask({ ...quiet, id: 'pinned-disk' }, { ...WORK[0], title: 'Free up machine disk space', project: 'solus' }, 0),
  ]
}
