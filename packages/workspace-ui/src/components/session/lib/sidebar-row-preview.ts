import type { SidebarSessionChild } from '../../../contexts/workspace/session-sidebar.store.svelte'
import type { PrChip, PrChoice, SidebarSession } from './sidebar-rows'

/**
 * Sample sessions for the row layout editor's preview. The preview draws the
 * real `SidebarRow` with them, so it cannot drift from the sidebar. They have
 * no tab and no session, so nothing on them opens or reads a host.
 */
export interface SidebarRowPreview {
  readonly task: SidebarSession
  readonly sessions: SidebarSessionChild[]
  readonly nestedSessions: SidebarSessionChild[]
  readonly prChip: PrChip | null
  readonly prChoices: PrChoice[]
  readonly isCurrent: boolean
}

const MINUTE = 60_000

function sampleTask(fields: Pick<SidebarSession, 'id' | 'title' | 'projectLabel' | 'status' | 'attention' | 'branchName'> & Partial<SidebarSession>): SidebarSession {
  return {
    key: fields.id,
    projectKey: `preview:${fields.projectLabel}`,
    groupKey: `preview:${fields.projectLabel}`,
    serverId: null,
    unread: false,
    createdAt: 0,
    runStartedAt: 0,
    lifecycle: 'active',
    completedAt: 0,
    snoozedUntil: 0,
    snoozeNote: null,
    lastReadAt: 0,
    woke: false,
    tabIds: [],
    ...fields,
  }
}

function sampleChild(task: SidebarSession, label: string, attention: SidebarSessionChild['attention']): SidebarSessionChild {
  return {
    branchName: task.branchName,
    label,
    attention,
    unread: false,
    serverId: null,
    runStartedAt: task.runStartedAt,
    lastActivityAt: 0,
  }
}

type SamplePr = Pick<SidebarRowPreview, 'prChip' | 'prChoices'>

function samplePr(number: number, title: string, state: PrChip['state']): SamplePr {
  return {
    prChip: { number, count: 1, state },
    prChoices: [{ number, targetScope: 'preview', title, url: null, pullRequest: null }],
  }
}

/** One session for each kind of row the sidebar shows most: working, waiting on you, finished, and quiet. */
export function sidebarRowPreviews(now: number): SidebarRowPreview[] {
  const working = sampleTask({
    id: 'preview-working',
    title: 'Keep host selection stable after a reconnect',
    projectLabel: 'solus',
    status: 'running',
    attention: 'running',
    branchName: 'fix/host-selection',
    runStartedAt: now - 4 * MINUTE,
  })
  const asking = sampleTask({
    id: 'preview-asking',
    title: 'Choose a cache key for transcript pages',
    projectLabel: 'solus',
    status: 'question',
    attention: 'awaiting',
    branchName: 'perf/transcript-cache',
  })
  const finished = sampleTask({
    id: 'preview-finished',
    title: 'Write the release notes for the sidebar row layout',
    projectLabel: 'docs',
    status: 'idle',
    attention: 'unread',
    unread: true,
    branchName: 'docs/release-notes',
  })
  const quiet = sampleTask({
    id: 'preview-quiet',
    title: 'Audit the settings sync for stale writes',
    projectLabel: 'solus-cloud',
    status: 'idle',
    attention: null,
    branchName: 'main',
  })
  const workingChild = sampleChild(working, 'Run the reconnect tests', 'running')
  return [
    { task: working, sessions: [{ ...sampleChild(working, working.title, 'running'), provider: 'codex', earlierProviders: ['claude-code'] }], nestedSessions: [workingChild], prChip: null, prChoices: [], isCurrent: true },
    { task: asking, sessions: [sampleChild(asking, asking.title, 'awaiting')], nestedSessions: [], ...samplePr(482, 'perf: cache transcript pages', 'open'), isCurrent: false },
    { task: finished, sessions: [sampleChild(finished, finished.title, 'unread')], nestedSessions: [], ...samplePr(479, 'docs: sidebar row layout', 'merged'), isCurrent: false },
    { task: quiet, sessions: [{ ...sampleChild(quiet, quiet.title, null), provider: 'claude-code' }], nestedSessions: [], prChip: null, prChoices: [], isCurrent: false },
  ]
}
